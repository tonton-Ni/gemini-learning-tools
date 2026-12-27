/**
 * Interactive Obsidian-style cognitive graph powered by HTML5 Canvas 2D.
 * - `deep`: live force-directed star map (drag nodes with spring physics, pan, zoom, hover neighborhood focus).
 * - `sys`: structured layered hierarchy (prereqs -> focus -> next, contrasts alongside), also pannable, zoomable & draggable.
 * Colors directly encode mastery state; zero text clutter or boxed card borders.
 */
import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'

export interface LearnGraphNode {
  readonly id: string
  readonly status: 'unseen' | 'exposed' | 'familiar' | 'mastered' | 'fading' | 'verified'
  readonly prereqs?: readonly string[]
  readonly next?: readonly string[]
  readonly contrasts?: readonly string[]
  readonly stale?: boolean
}

export type LearnGraphFacetName = 'definition' | 'derivation' | 'boundary' | 'pitfalls' | 'transfer'
export type LearnGraphFacetState = 'missing' | 'exposed' | 'verified'

export interface LearnGraphProps {
  readonly mode: 'sys' | 'deep'
  readonly nodes: readonly LearnGraphNode[]
  readonly focusNodeId: string | null
  readonly roadmaps: Readonly<Record<string, Partial<Record<LearnGraphFacetName, LearnGraphFacetState>>>>
  readonly threads: readonly string[]
  readonly labelFontSize?: number
  /** Active P3 challenge target node ids; highlights targets + 1-hop deps, dims others to ~35%. */
  readonly challengeTargets?: readonly string[]
  readonly onSelectFocus: (nodeId: string) => void
  readonly onCycleFacet: (node: LearnGraphNode, facet: LearnGraphFacetName) => void
}

interface SimNode {
  id: string
  label: string
  x: number
  y: number
  vx: number
  vy: number
  r: number
  color: string
  isThread: boolean
  isFocus: boolean
  pinned?: boolean
  degree?: number
  nodeRef?: LearnGraphNode
  targetX?: number
  targetY?: number
}

interface SimEdge {
  source: SimNode
  target: SimNode
  kind: 'prereq' | 'next' | 'contrast' | 'thread'
}

const FONT = '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif'

const COLORS = {
  exposed: '#f59e0b',   // 橙色：刚接触
  familiar: '#3b82f6',  // 蓝色：差不多懂了
  mastered: '#22c55e',  // 绿色：完全掌握
  fading: '#ef4444',    // 红色：可能快忘记了 / 有点不太清楚
  unseen: '#64748b',    // 淡灰：纯占位未接触
  thread: '#a78bfa',    // 柔紫：待拆支线
  contrast: '#fb923c',  // 暖橙：对比概念
  focusRingSys: '#60a5fa',
  focusRingDeep: '#a78bfa',
  highlightEdge: '#a855f7',
  highlightNode: '#a855f7',
  edgeDefault: 'rgba(148, 163, 184, 0.22)',
  edgeContrast: 'rgba(251, 146, 60, 0.42)',
  edgeThread: 'rgba(167, 139, 250, 0.34)',
  label: 'rgba(226, 232, 240, 0.86)',
  labelDim: 'rgba(148, 163, 184, 0.16)',
  labelBright: '#f8fafc',
} as const

function colorForNode(node: LearnGraphNode): string {
  if (node.status === 'fading' || node.stale === true) return COLORS.fading
  if (node.status === 'mastered' || node.status === 'verified') return COLORS.mastered
  if (node.status === 'familiar') return COLORS.familiar
  if (node.status === 'exposed') return COLORS.exposed
  return COLORS.unseen
}

function truncateLabel(text: string, max = 8): string {
  const clean = text.trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

function buildGraph(
  mode: 'sys' | 'deep',
  rawNodes: readonly LearnGraphNode[],
  threads: readonly string[],
  focusNodeId: string | null,
  prevPositions: Map<string, { x: number; y: number }>,
  pinnedIds: Set<string>,
): { nodes: SimNode[]; edges: SimEdge[] } {
  const nodes: SimNode[] = []
  const byId = new Map<string, SimNode>()
  const edges: SimEdge[] = []
  const edgeKeys = new Set<string>()
  const focusId = rawNodes.find(n => n.id === focusNodeId)?.id ?? rawNodes[0]?.id ?? null

  const ensureNode = (
    id: string,
    label: string,
    color: string,
    r: number,
    isThread: boolean,
    nodeRef?: LearnGraphNode,
  ): SimNode => {
    const existing = byId.get(id)
    if (existing !== undefined) return existing
    const prev = prevPositions.get(id)
    const angle = nodes.length * 2.39996
    const dist = nodes.length === 0 ? 0 : 72 + Math.sqrt(nodes.length) * 44
    const simNode: SimNode = {
      id,
      label: truncateLabel(label),
      x: prev?.x ?? Math.cos(angle) * dist,
      y: prev?.y ?? Math.sin(angle) * dist,
      vx: 0,
      vy: 0,
      r,
      color,
      isThread,
      isFocus: id === focusId,
      pinned: pinnedIds.has(id),
      degree: 0,
      ...(nodeRef !== undefined ? { nodeRef } : {}),
    }
    nodes.push(simNode)
    byId.set(id, simNode)
    return simNode
  }

  const addEdge = (a: SimNode, b: SimNode, kind: SimEdge['kind']): void => {
    if (a.id === b.id) return
    const key = kind === 'contrast' || kind === 'thread'
      ? (a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`)
      : `${a.id}->${b.id}`
    const reverseKey = `${b.id}->${a.id}`
    const pairKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`
    if (edgeKeys.has(key) || edgeKeys.has(reverseKey) || edgeKeys.has(pairKey)) return
    edgeKeys.add(kind === 'contrast' || kind === 'thread' ? pairKey : key)
    edges.push({ source: a, target: b, kind })
  }

  for (const n of rawNodes) {
    ensureNode(n.id, n.id, colorForNode(n), n.id === focusId ? 9.5 : (n.status === 'mastered' || n.status === 'verified' ? 7.2 : 5.8), false, n)
  }

  for (const n of rawNodes) {
    const self = byId.get(n.id)
    if (self === undefined) continue
    for (const p of n.prereqs ?? []) {
      const target = byId.get(p) ?? ensureNode(p, p, COLORS.unseen, 5.5, false)
      addEdge(target, self, 'prereq')
    }
    for (const nx of n.next ?? []) {
      const target = byId.get(nx) ?? ensureNode(nx, nx, COLORS.unseen, 5.5, false)
      addEdge(self, target, 'next')
    }
    for (const c of n.contrasts ?? []) {
      const target = byId.get(c) ?? ensureNode(c, c, COLORS.contrast, 5.5, false)
      addEdge(self, target, 'contrast')
    }
  }

  // Transitive reduction in SYS mode: if A -> ... -> C exists via >= 2 directed hops,
  // drop the redundant direct edge A -> C so only the cleanest dependency chain shows.
  if (mode === 'sys') {
    const directedAdj = new Map<string, string[]>()
    for (const edge of edges) {
      if (edge.kind !== 'prereq' && edge.kind !== 'next') continue
      const list = directedAdj.get(edge.source.id) ?? []
      list.push(edge.target.id)
      directedAdj.set(edge.source.id, list)
    }
    const isReachableIndirectly = (startId: string, goalId: string): boolean => {
      const queue: string[] = []
      const visited = new Set<string>([startId])
      for (const nextId of directedAdj.get(startId) ?? []) {
        if (nextId === goalId) continue // skip direct edge startId -> goalId
        if (!visited.has(nextId)) {
          visited.add(nextId)
          queue.push(nextId)
        }
      }
      while (queue.length > 0) {
        const cur = queue.shift() as string
        for (const nextId of directedAdj.get(cur) ?? []) {
          if (nextId === goalId) return true
          if (!visited.has(nextId)) {
            visited.add(nextId)
            queue.push(nextId)
          }
        }
      }
      return false
    }
    for (let i = edges.length - 1; i >= 0; i -= 1) {
      const edge = edges[i]
      if (edge !== undefined && (edge.kind === 'prereq' || edge.kind === 'next')) {
        if (isReachableIndirectly(edge.source.id, edge.target.id)) {
          edges.splice(i, 1)
        }
      }
    }
  }

  if (mode === 'deep') {
    const anchor = (focusId !== null ? byId.get(focusId) : undefined) ?? nodes[0]
    for (const t of threads) {
      const trimmed = t.trim()
      if (!trimmed) continue
      const existing = byId.get(trimmed)
      const node = existing ?? ensureNode(`thread:${trimmed}`, trimmed, COLORS.thread, 5.2, true)
      if (anchor !== undefined) addEdge(anchor, node, 'thread')
    }
  }

  // In SYS mode, compute clean hierarchical target positions (layer by dependency depth).
  if (mode === 'sys' && nodes.length > 0) {
    const depth = new Map<string, number>()
    const rawById = new Map<string, LearnGraphNode>()
    for (const n of rawNodes) rawById.set(n.id, n)

    // Place focus at layer 0, its prereqs at -1, its next/reverse-prereqs at +1, contrasts beside it at layer 0.
    const contrastSet = new Set<string>()
    if (focusId !== null) {
      depth.set(focusId, 0)
      const fNode = rawById.get(focusId)
      for (const p of fNode?.prereqs ?? []) depth.set(p, -1)
      for (const nx of fNode?.next ?? []) depth.set(nx, 1)
      for (const c of fNode?.contrasts ?? []) {
        depth.set(c, 0)
        contrastSet.add(c)
      }
      for (const n of rawNodes) {
        if ((n.prereqs ?? []).includes(focusId) && !depth.has(n.id)) depth.set(n.id, 1)
      }
    }

    // Relax remaining connected nodes into layers.
    for (let pass = 0; pass < 3; pass += 1) {
      for (const edge of edges) {
        if (edge.kind === 'contrast') continue
        const sd = depth.get(edge.source.id)
        const td = depth.get(edge.target.id)
        if (sd !== undefined && td === undefined) depth.set(edge.target.id, sd + 1)
        else if (td !== undefined && sd === undefined) depth.set(edge.source.id, td - 1)
      }
    }

    const layers = new Map<number, SimNode[]>()
    for (const n of nodes) {
      const layer = depth.get(n.id) ?? 2
      const bucket = layers.get(layer) ?? []
      bucket.push(n)
      layers.set(layer, bucket)
    }

    const sortedLayers = [...layers.keys()].sort((a, b) => a - b)
    const rowGap = 92
    const colGap = 110
    const midIndex = (sortedLayers.length - 1) / 2
    sortedLayers.forEach((layer, rowIndex) => {
      const list = layers.get(layer) ?? []
      // Put focus in the center and contrast nodes to its right.
      list.sort((a, b) => {
        if (a.id === focusId) return -1
        if (b.id === focusId) return 1
        if (contrastSet.has(a.id) && !contrastSet.has(b.id)) return 1
        if (!contrastSet.has(a.id) && contrastSet.has(b.id)) return -1
        return a.id.localeCompare(b.id)
      })
      const targetY = (rowIndex - midIndex) * rowGap
      if (layer === 0 && focusId !== null) {
        const others = list.filter(item => item.id !== focusId)
        const fItem = list.find(item => item.id === focusId)
        if (fItem !== undefined) {
          fItem.targetX = 0
          fItem.targetY = targetY
          if (!prevPositions.has(fItem.id)) { fItem.x = 0; fItem.y = targetY }
        }
        others.forEach((item, idx) => {
          const offset = contrastSet.has(item.id) ? 128 + idx * 96 : -128 - idx * 96
          item.targetX = offset
          item.targetY = targetY
          if (!prevPositions.has(item.id)) { item.x = offset; item.y = targetY }
        })
      } else {
        const span = (list.length - 1) * colGap
        list.forEach((item, idx) => {
          const tx = idx * colGap - span / 2
          item.targetX = tx
          item.targetY = targetY
          if (!prevPositions.has(item.id)) { item.x = tx; item.y = targetY }
        })
      }
    })
  }

  // Scale node radius naturally by connection degree (like native Obsidian graph).
  const deg = new Map<string, number>()
  for (const edge of edges) {
    deg.set(edge.source.id, (deg.get(edge.source.id) ?? 0) + 1)
    deg.set(edge.target.id, (deg.get(edge.target.id) ?? 0) + 1)
  }
  for (const n of nodes) {
    const d = deg.get(n.id) ?? 0
    n.degree = d
    const base = n.isThread
      ? 4.8
      : n.id === focusId
        ? 8.5
        : (n.nodeRef?.status === 'mastered' || n.nodeRef?.status === 'verified' ? 6.6 : 5.4)
    n.r = base + Math.min(3.8, d * 0.65)
  }

  return { nodes, edges }
}

/**
 * Interactive Obsidian-style Canvas graph for both `deep` and `sys` modes.
 */
export function LearnGraph(props: LearnGraphProps): ReactNode {
  const { mode, nodes: rawNodes, focusNodeId, threads, labelFontSize = 11, challengeTargets, onSelectFocus } = props
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const positionsRef = useRef<Map<string, { x: number; y: number }>>(new Map())
  const pinnedRef = useRef<Set<string>>(new Set())
  const alphaRef = useRef<number>(1.0)
  const topologyKeyRef = useRef<string>('')
  const viewRef = useRef<{ ox: number; oy: number; scale: number }>({ ox: 0, oy: 0, scale: 1 })
  const simRef = useRef<{ nodes: SimNode[]; edges: SimEdge[] }>({ nodes: [], edges: [] })
  const hoveredRef = useRef<SimNode | null>(null)
  const draggedRef = useRef<{ node: SimNode; moved: boolean } | null>(null)
  const panningRef = useRef<{ startX: number; startY: number; startOx: number; startOy: number } | null>(null)
  const prevColorsRef = useRef<Map<string, string>>(new Map())
  const pulseRef = useRef<Map<string, { color: string; startMs: number }>>(new Map())
  const onSelectFocusRef = useRef(onSelectFocus)
  onSelectFocusRef.current = onSelectFocus
  const modeRef = useRef(mode)
  modeRef.current = mode
  const fontSizeRef = useRef(labelFontSize)
  fontSizeRef.current = labelFontSize
  const challengeRef = useRef<readonly string[]>(challengeTargets ?? [])
  challengeRef.current = challengeTargets ?? []

  // Rebuild graph structure whenever data or mode changes, preserving dragged/pinned positions.
  // Detect mastery color changes to trigger a brief pulse halo so progress is immediately visible.
  useEffect(() => {
    const next = buildGraph(mode, rawNodes, threads, focusNodeId, positionsRef.current, pinnedRef.current)
    const topoKey = `${mode}:${next.nodes.length}:${next.edges.length}`
    if (topoKey !== topologyKeyRef.current) {
      topologyKeyRef.current = topoKey
      alphaRef.current = 0.85
    }
    const now = performance.now()
    for (const n of next.nodes) {
      if (n.isThread) continue
      const prevColor = prevColorsRef.current.get(n.id)
      if (prevColor !== undefined && prevColor !== n.color) {
        pulseRef.current.set(n.id, { color: n.color, startMs: now })
      }
      prevColorsRef.current.set(n.id, n.color)
    }
    simRef.current = next
  }, [mode, rawNodes, threads, focusNodeId])

  // Main animation + interaction loop.
  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (canvas === null || container === null) return
    const ctx = canvas.getContext('2d')
    if (ctx === null) return

    let width = 320
    let height = 420
    const syncSize = (): void => {
      const rect = container.getBoundingClientRect()
      width = Math.max(120, Math.floor(rect.width))
      height = Math.max(240, Math.floor(rect.height))
      const dpr = window.devicePixelRatio || 1
      canvas.width = Math.floor(width * dpr)
      canvas.height = Math.floor(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    syncSize()
    const observer = new ResizeObserver(syncSize)
    observer.observe(container)

    const toWorld = (clientX: number, clientY: number): { x: number; y: number } => {
      const rect = canvas.getBoundingClientRect()
      const sx = clientX - rect.left
      const sy = clientY - rect.top
      const { ox, oy, scale } = viewRef.current
      return { x: (sx - width / 2 - ox) / scale, y: (sy - height / 2 - oy) / scale }
    }

    const pickNode = (wx: number, wy: number): SimNode | null => {
      const { scale } = viewRef.current
      const hitPad = 10 / scale
      let best: SimNode | null = null
      let bestDist = Infinity
      for (const n of simRef.current.nodes) {
        const dx = wx - n.x
        const dy = wy - n.y
        const d = Math.hypot(dx, dy)
        if (d <= n.r + hitPad && d < bestDist) {
          best = n
          bestDist = d
        }
      }
      return best
    }

    const onPointerDown = (e: PointerEvent): void => {
      if (e.button !== 0) return
      canvas.setPointerCapture(e.pointerId)
      const world = toWorld(e.clientX, e.clientY)
      const hit = pickNode(world.x, world.y)
      if (hit !== null) {
        draggedRef.current = { node: hit, moved: false }
        hoveredRef.current = hit
      } else {
        panningRef.current = {
          startX: e.clientX,
          startY: e.clientY,
          startOx: viewRef.current.ox,
          startOy: viewRef.current.oy,
        }
      }
    }

    const onPointerMove = (e: PointerEvent): void => {
      const dragged = draggedRef.current
      const panning = panningRef.current
      if (dragged !== null) {
        const world = toWorld(e.clientX, e.clientY)
        const dist = Math.hypot(world.x - dragged.node.x, world.y - dragged.node.y)
        if (dist > 3) dragged.moved = true
        dragged.node.x = world.x
        dragged.node.y = world.y
        dragged.node.vx = 0
        dragged.node.vy = 0
        alphaRef.current = Math.max(alphaRef.current, 0.30)
        canvas.style.cursor = 'grabbing'
        return
      }
      if (panning !== null) {
        viewRef.current.ox = panning.startOx + (e.clientX - panning.startX)
        viewRef.current.oy = panning.startOy + (e.clientY - panning.startY)
        canvas.style.cursor = 'grabbing'
        return
      }
      const world = toWorld(e.clientX, e.clientY)
      const hit = pickNode(world.x, world.y)
      hoveredRef.current = hit
      canvas.style.cursor = hit !== null ? 'pointer' : 'grab'
    }

    const onPointerUp = (e: PointerEvent): void => {
      const dragged = draggedRef.current
      if (dragged !== null) {
        if (!dragged.moved) {
          // Select any clicked node (even isolated or placeholder nodes) without hiding the rest of the graph.
          onSelectFocusRef.current(dragged.node.nodeRef?.id ?? dragged.node.id)
        } else {
          // Pin dragged node where the user dropped it so physics never pulls it back into a clump.
          dragged.node.pinned = true
          dragged.node.vx = 0
          dragged.node.vy = 0
          pinnedRef.current.add(dragged.node.id)
        }
      }
      draggedRef.current = null
      panningRef.current = null
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId)
      canvas.style.cursor = hoveredRef.current !== null ? 'pointer' : 'grab'
    }

    const onContextMenu = (e: MouseEvent): void => {
      const world = toWorld(e.clientX, e.clientY)
      const hit = pickNode(world.x, world.y)
      if (hit !== null && hit.pinned) {
        e.preventDefault()
        hit.pinned = false
        pinnedRef.current.delete(hit.id)
        alphaRef.current = Math.max(alphaRef.current, 0.35)
      }
    }

    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const sx = e.clientX - rect.left - width / 2
      const sy = e.clientY - rect.top - height / 2
      const factor = Math.exp(-e.deltaY * 0.0014)
      const prev = viewRef.current.scale
      const next = Math.min(3.2, Math.max(0.32, prev * factor))
      const ratio = next / prev
      viewRef.current.ox = sx - (sx - viewRef.current.ox) * ratio
      viewRef.current.oy = sy - (sy - viewRef.current.oy) * ratio
      viewRef.current.scale = next
    }

    const onDoubleClick = (): void => {
      const list = simRef.current.nodes
      if (list.length === 0) {
        viewRef.current = { ox: 0, oy: 0, scale: 1 }
        return
      }
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
      for (const n of list) {
        if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) continue
        if (n.x < minX) minX = n.x
        if (n.x > maxX) maxX = n.x
        if (n.y < minY) minY = n.y
        if (n.y > maxY) maxY = n.y
      }
      if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
        viewRef.current = { ox: 0, oy: 0, scale: 1 }
        return
      }
      const cx = (minX + maxX) / 2
      const cy = (minY + maxY) / 2
      const spanW = Math.max(80, maxX - minX + 100)
      const spanH = Math.max(80, maxY - minY + 100)
      const fitScale = Math.min(1.6, Math.max(0.45, Math.min(width / spanW, height / spanH)))
      viewRef.current = { ox: -cx * fitScale, oy: -cy * fitScale, scale: fitScale }
    }

    canvas.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    canvas.addEventListener('dblclick', onDoubleClick)
    canvas.addEventListener('contextmenu', onContextMenu)

    let rafId = 0
    const tick = (): void => {
      const { nodes, edges } = simRef.current
      const isSys = modeRef.current === 'sys'
      const draggedNode = draggedRef.current?.node ?? null

      // Native Obsidian-style d3-force cooling simulation (`alpha` decays cleanly to 0).
      // Pinned nodes stay exactly where the user dropped them while neighbors relax smoothly.
      const alpha = alphaRef.current
      if (alpha >= 0.004) {
        const repulsion = 5200
        for (let i = 0; i < nodes.length; i += 1) {
          const a = nodes[i]
          if (a === undefined) continue
          for (let j = i + 1; j < nodes.length; j += 1) {
            const b = nodes[j]
            if (b === undefined) continue
            let dx = b.x - a.x
            let dy = b.y - a.y
            let d2 = dx * dx + dy * dy
            if (d2 < 1) { dx = 1; dy = 0 }
            const clampedD2 = Math.max(360, d2)
            const d = Math.sqrt(Math.max(1, d2))
            const force = (repulsion / clampedD2) * alpha
            const fx = (dx / d) * force
            const fy = (dy / d) * force
            if (a !== draggedNode && !a.pinned) { a.vx -= fx; a.vy -= fy }
            if (b !== draggedNode && !b.pinned) { b.vx += fx; b.vy += fy }
          }
        }
        for (const edge of edges) {
          const a = edge.source
          const b = edge.target
          const dx = b.x - a.x
          const dy = b.y - a.y
          const d = Math.hypot(dx, dy) || 1
          const rest = edge.kind === 'thread' ? 112 : (isSys ? 104 : 98)
          const pull = (d - rest) * 0.024 * alpha
          const fx = (dx / d) * pull
          const fy = (dy / d) * pull
          if (a !== draggedNode && !a.pinned) { a.vx += fx; a.vy += fy }
          if (b !== draggedNode && !b.pinned) { b.vx -= fx; b.vy -= fy }
        }
        const centerPull = 0.0042 * alpha
        for (const n of nodes) {
          if (n === draggedNode || n.pinned) {
            n.vx = 0
            n.vy = 0
            continue
          }
          n.vx = (n.vx - n.x * centerPull) * 0.80
          n.vy = (n.vy - n.y * centerPull) * 0.80
          const spd = Math.hypot(n.vx, n.vy)
          if (spd > 14) {
            const k = 14 / spd
            n.vx *= k
            n.vy *= k
          }
          n.x += n.vx
          n.y += n.vy
        }
        if (draggedNode === null) {
          alphaRef.current = alpha * 0.968
        }
      }

      // Persist coordinates so updates never scatter the graph.
      for (const n of nodes) {
        positionsRef.current.set(n.id, { x: n.x, y: n.y })
      }

      // Render Obsidian-style graph.
      ctx.clearRect(0, 0, width, height)
      const { ox, oy, scale } = viewRef.current
      ctx.save()
      ctx.translate(width / 2 + ox, height / 2 + oy)
      ctx.scale(scale, scale)

      const hovered = hoveredRef.current
      const neighborIds = new Set<string>()
      if (hovered !== null) {
        neighborIds.add(hovered.id)
        for (const edge of edges) {
          if (edge.source.id === hovered.id) neighborIds.add(edge.target.id)
          else if (edge.target.id === hovered.id) neighborIds.add(edge.source.id)
        }
      }

      // P3 active challenge subgraph: highlight target_nodes + 1-hop deps; dim the rest to ~35%.
      const challengeTargetsList = challengeRef.current
      const hasChallenge = challengeTargetsList.length > 0
      const challengeSet = new Set<string>()
      if (hasChallenge) {
        for (const id of challengeTargetsList) challengeSet.add(id)
        for (const edge of edges) {
          if (challengeTargetsList.includes(edge.source.id)) challengeSet.add(edge.target.id)
          if (challengeTargetsList.includes(edge.target.id)) challengeSet.add(edge.source.id)
        }
      }

      // Draw edges: keep all nodes and links visible regardless of selection;
      // only soften non-neighbors while actively hovering or outside active challenge.
      for (const edge of edges) {
        const isActive = hovered !== null
          && (edge.source.id === hovered.id || edge.target.id === hovered.id)
        const isFocusEdge = edge.source.isFocus || edge.target.isFocus
        const inChallenge = !hasChallenge || (challengeSet.has(edge.source.id) && challengeSet.has(edge.target.id))
        const isDim = (hovered !== null && !isActive) || !inChallenge
        ctx.beginPath()
        ctx.moveTo(edge.source.x, edge.source.y)
        ctx.lineTo(edge.target.x, edge.target.y)
        if (edge.kind === 'contrast' || edge.kind === 'thread') ctx.setLineDash([4 / scale, 4 / scale])
        else ctx.setLineDash([])
        if (isActive) {
          ctx.strokeStyle = isSys ? COLORS.focusRingSys : COLORS.highlightEdge
          ctx.lineWidth = 1.6 / scale
          ctx.globalAlpha = 0.95
        } else if (isFocusEdge && hovered === null && inChallenge) {
          ctx.strokeStyle = isSys ? 'rgba(96, 165, 250, 0.5)' : 'rgba(168, 85, 247, 0.48)'
          ctx.lineWidth = 1.2 / scale
          ctx.globalAlpha = 0.9
        } else {
          ctx.strokeStyle = edge.kind === 'contrast'
            ? COLORS.edgeContrast
            : edge.kind === 'thread'
              ? COLORS.edgeThread
              : COLORS.edgeDefault
          ctx.lineWidth = 0.85 / scale
          ctx.globalAlpha = isDim ? (hasChallenge && !inChallenge ? 0.25 : 0.28) : 0.85
        }
        ctx.stroke()

        // Directed arrowheads:
        // - SYS: foundation -> main content (`prereq`, `next`); `contrast` stays undirected.
        // - DEEP: exploration direction (`next`); `contrast` / `thread` / self-linked stay undirected.
        const showArrow = isSys
          ? (edge.kind === 'prereq' || edge.kind === 'next')
          : edge.kind === 'next'
        if (showArrow) {
          const dx = edge.target.x - edge.source.x
          const dy = edge.target.y - edge.source.y
          const dist = Math.hypot(dx, dy)
          const targetR = hovered?.id === edge.target.id ? edge.target.r * 1.28 : edge.target.r
          if (dist > targetR + 8 / scale) {
            const ux = dx / dist
            const uy = dy / dist
            const tipX = edge.target.x - ux * (targetR + 3 / scale)
            const tipY = edge.target.y - uy * (targetR + 3 / scale)
            const headLen = Math.min(8 / scale, Math.max(5 / scale, dist * 0.16))
            const headWidth = headLen * 0.58
            const baseX = tipX - ux * headLen
            const baseY = tipY - uy * headLen
            ctx.beginPath()
            ctx.moveTo(tipX, tipY)
            ctx.lineTo(baseX - uy * headWidth, baseY + ux * headWidth)
            ctx.lineTo(baseX + uy * headWidth, baseY - ux * headWidth)
            ctx.closePath()
            ctx.fillStyle = ctx.strokeStyle
            ctx.setLineDash([])
            ctx.fill()
          }
        }
      }
      ctx.setLineDash([])

      // Draw nodes + minimal labels (always keep every node readable even when one is selected).
      const baseFontSize = fontSizeRef.current
      ctx.font = `500 ${Math.max(8, baseFontSize / Math.sqrt(scale))}px ${FONT}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'top'
      for (const n of nodes) {
        const isHovered = hovered?.id === n.id
        const isNeighbor = hovered !== null && neighborIds.has(n.id)
        const inChallenge = !hasChallenge || challengeSet.has(n.id)
        const isDim = (hovered !== null && !isNeighbor) || !inChallenge
        const radius = isHovered ? n.r * 1.28 : n.r
        const fillColor = isHovered ? (isSys ? COLORS.focusRingSys : COLORS.highlightNode) : n.color

        ctx.globalAlpha = isDim ? (hasChallenge && !inChallenge ? 0.35 : 0.4) : 1

        // Expanding pulse halo whenever a node changes mastery color.
        const pulse = pulseRef.current.get(n.id)
        if (pulse !== undefined) {
          const elapsed = performance.now() - pulse.startMs
          const duration = 1400
          if (elapsed >= duration) {
            pulseRef.current.delete(n.id)
          } else {
            const t = elapsed / duration
            const easeOut = 1 - Math.pow(1 - t, 3)
            ctx.save()
            ctx.globalAlpha = (1 - t) * 0.75
            ctx.beginPath()
            ctx.arc(n.x, n.y, radius + (4 + easeOut * 18) / scale, 0, Math.PI * 2)
            ctx.strokeStyle = pulse.color
            ctx.lineWidth = (2.4 - easeOut * 1.4) / scale
            ctx.stroke()
            ctx.restore()
          }
        }

        if (n.isFocus || isHovered) {
          ctx.beginPath()
          ctx.arc(n.x, n.y, radius + 4 / scale, 0, Math.PI * 2)
          ctx.strokeStyle = isSys ? 'rgba(96,165,250,0.45)' : 'rgba(168,85,247,0.45)'
          ctx.lineWidth = 1.5 / scale
          ctx.stroke()
        }

        ctx.beginPath()
        ctx.arc(n.x, n.y, radius, 0, Math.PI * 2)
        ctx.fillStyle = fillColor
        ctx.fill()

        // Native Obsidian zoom text-fade: smoothly hide non-hovered/non-focus labels when zoomed far out.
        const labelAlpha = (isHovered || n.isFocus)
          ? 1
          : (scale < 0.52 ? Math.max(0, (scale - 0.34) / 0.18) : 1)
        if (labelAlpha > 0.02) {
          ctx.save()
          ctx.globalAlpha *= labelAlpha
          ctx.fillStyle = isHovered ? COLORS.labelBright : (isDim ? COLORS.labelDim : COLORS.label)
          ctx.fillText(n.label, n.x, n.y + radius + 5 / scale)
          ctx.restore()
        }
      }

      ctx.restore()
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(rafId)
      observer.disconnect()
      canvas.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('wheel', onWheel)
      canvas.removeEventListener('dblclick', onDoubleClick)
      canvas.removeEventListener('contextmenu', onContextMenu)
    }
  }, [])

  return (
    <div
      ref={containerRef}
      data-learn-graph={mode}
      style={{
        position: 'relative',
        flex: '1 1 auto',
        width: '100%',
        height: '100%',
        minHeight: '300px',
        overflow: 'hidden',
        touchAction: 'none',
      }}
    >
      <canvas ref={canvasRef} style={{ display: 'block', width: '100%', height: '100%' }} />
    </div>
  )
}
