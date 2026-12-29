/**
 * Interactive Obsidian-style cognitive graph powered by HTML5 Canvas 2D and the
 * exact `d3-force` 3.0 simulation math (phyllotaxis seed, `1/d` many-body charge,
 * degree-biased `forceLink`, `forceCollide`, `forceX/Y` center force, `alpha` cooling).
 *
 * Includes a subtle collapsed-by-default `力场` settings popover matching Obsidian's
 * native controls (向心力 / 排斥力 / 链接力 / 链接距离 / 拖动后固定节点 / 重置).
 */
import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'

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

interface ForceConfig {
  centerForce: number
  repelForce: number
  linkForce: number
  linkDistance: number
  pinOnDrag: boolean
}

const DEFAULT_FORCES: ForceConfig = {
  centerForce: 0.055,
  repelForce: 220,
  linkForce: 0.72,
  linkDistance: 88,
  pinOnDrag: false,
}

const ALPHA_MIN = 0.001
const ALPHA_DECAY = 1 - Math.pow(ALPHA_MIN, 1 / 300) // ~0.0228 (d3-force default)
const VELOCITY_DECAY = 0.4 // d3-force default (factor = 0.6)
const DISTANCE_MIN2 = 1
const DISTANCE_MAX2 = 340 * 340
const PHYLLOTAXIS_RADIUS = 10
const PHYLLOTAXIS_ANGLE = Math.PI * (3 - Math.sqrt(5))

interface SimNode {
  id: string
  label: string
  x: number
  y: number
  vx: number
  vy: number
  fx?: number
  fy?: number
  r: number
  degree: number
  color: string
  isThread: boolean
  isFocus: boolean
  dimAlpha: number
  nodeRef?: LearnGraphNode
}

interface SimEdge {
  source: SimNode
  target: SimNode
  kind: 'prereq' | 'next' | 'contrast' | 'thread'
}

const FONT = '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif'

const COLORS = {
  exposed: '#f59e0b',
  familiar: '#3b82f6',
  mastered: '#22c55e',
  fading: '#ef4444',
  unseen: '#64748b',
  thread: '#a78bfa',
  contrast: '#fb923c',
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

function stepD3Force(
  nodes: SimNode[],
  edges: SimEdge[],
  alpha: number,
  forces: ForceConfig,
): void {
  const nLen = nodes.length

  // 1. forceManyBody: inverse-square distance w = (strength * alpha) / d2 (true 1/d repulsion).
  const chargeStrength = -forces.repelForce
  for (let i = 0; i < nLen; i += 1) {
    const a = nodes[i]
    if (!a) continue
    for (let j = i + 1; j < nLen; j += 1) {
      const b = nodes[j]
      if (!b) continue
      let dx = b.x - a.x
      let dy = b.y - a.y
      let l2 = dx * dx + dy * dy
      if (l2 >= DISTANCE_MAX2) continue
      if (dx === 0) { dx = (i - j) * 1e-4 || 1e-4; l2 = dx * dx + dy * dy }
      if (dy === 0) { dy = (j - i) * 1e-4 || 1e-4; l2 = dx * dx + dy * dy }
      if (l2 < DISTANCE_MIN2) l2 = Math.sqrt(DISTANCE_MIN2 * l2)
      const w = (chargeStrength * alpha) / l2
      a.vx += dx * w
      a.vy += dy * w
      b.vx -= dx * w
      b.vy -= dy * w
    }
  }

  // 2. forceLink: verbatim d3-force degree-biased spring with velocity prediction.
  for (const edge of edges) {
    const s = edge.source
    const t = edge.target
    const sDeg = Math.max(1, s.degree)
    const tDeg = Math.max(1, t.degree)
    let dx = t.x + t.vx - s.x - s.vx
    let dy = t.y + t.vy - s.y - s.vy
    if (dx === 0 && dy === 0) dx = 1e-4
    const d = Math.hypot(dx, dy) || 1e-6
    const dist = edge.kind === 'thread' ? forces.linkDistance * 1.12 : forces.linkDistance
    const bias = sDeg / (sDeg + tDeg)
    const strength = forces.linkForce / Math.min(sDeg, tDeg)
    const l = ((d - dist) / d) * alpha * strength
    t.vx -= dx * l * bias
    t.vy -= dy * l * bias
    s.vx += dx * l * (1 - bias)
    s.vy += dy * l * (1 - bias)
  }

  // 3. forceCollide: soft separation so circles and labels never stack.
  for (let i = 0; i < nLen; i += 1) {
    const a = nodes[i]
    if (!a) continue
    const aFixed = a.fx !== undefined && a.fy !== undefined
    for (let j = i + 1; j < nLen; j += 1) {
      const b = nodes[j]
      if (!b) continue
      const bFixed = b.fx !== undefined && b.fy !== undefined
      if (aFixed && bFixed) continue
      const minDist = a.r + b.r + 22
      let dx = b.x + b.vx - a.x - a.vx
      let dy = b.y + b.vy - a.y - a.vy
      const d = Math.hypot(dx, dy)
      if (d >= minDist) continue
      if (d === 0) dx = 1e-3
      const push = ((minDist - d) / (d || 1)) * 0.35
      const px = dx * push
      const py = dy * push
      if (!aFixed && !bFixed) {
        a.vx -= px * 0.5
        a.vy -= py * 0.5
        b.vx += px * 0.5
        b.vy += py * 0.5
      } else if (!aFixed) {
        a.vx -= px
        a.vy -= py
      } else {
        b.vx += px
        b.vy += py
      }
    }
  }

  // 4. forceX(0) + forceY(0) (Obsidian Center Force) + velocityDecay integration.
  const damp = 1 - VELOCITY_DECAY
  for (const n of nodes) {
    if (n.fx !== undefined && n.fy !== undefined) {
      n.x = n.fx
      n.y = n.fy
      n.vx = 0
      n.vy = 0
      continue
    }
    n.vx += (0 - n.x) * forces.centerForce * alpha
    n.vy += (0 - n.y) * forces.centerForce * alpha
    n.vx *= damp
    n.vy *= damp
    n.x += n.vx
    n.y += n.vy
  }
}

function buildGraph(
  mode: 'sys' | 'deep',
  rawNodes: readonly LearnGraphNode[],
  threads: readonly string[],
  focusNodeId: string | null,
  prevPositions: Map<string, { x: number; y: number }>,
  pinnedMap: Map<string, { x: number; y: number }>,
): { nodes: SimNode[]; edges: SimEdge[]; hasNewNode: boolean } {
  const nodes: SimNode[] = []
  const byId = new Map<string, SimNode>()
  const edges: SimEdge[] = []
  const edgeKeys = new Set<string>()
  const focusId = rawNodes.find(n => n.id === focusNodeId)?.id ?? rawNodes[0]?.id ?? null
  let hasNewNode = false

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
    const pinned = pinnedMap.get(id)
    const prev = prevPositions.get(id)
    if (!pinned && !prev) hasNewNode = true
    // Exact d3-force phyllotaxis initial seed.
    const idx = nodes.length
    const radius = PHYLLOTAXIS_RADIUS * Math.sqrt(0.5 + idx)
    const angle = idx * PHYLLOTAXIS_ANGLE
    const simNode: SimNode = {
      id,
      label: truncateLabel(label),
      x: pinned?.x ?? prev?.x ?? radius * Math.cos(angle),
      y: pinned?.y ?? prev?.y ?? radius * Math.sin(angle),
      vx: 0,
      vy: 0,
      ...(pinned ? { fx: pinned.x, fy: pinned.y } : {}),
      r,
      degree: 0,
      color,
      isThread,
      isFocus: id === focusId,
      dimAlpha: 1,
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
    ensureNode(n.id, n.id, colorForNode(n), 6, false, n)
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

  // Transitive reduction in SYS mode keeps dependency chains crisp.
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
        if (nextId === goalId) continue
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

  // Compute node degree for both degree-biased link force and Obsidian-style node sizing.
  for (const edge of edges) {
    edge.source.degree += 1
    edge.target.degree += 1
  }
  for (const n of nodes) {
    const base = n.isThread
      ? 4.8
      : n.id === focusId
        ? 8.5
        : (n.nodeRef?.status === 'mastered' || n.nodeRef?.status === 'verified' ? 6.6 : 5.4)
    n.r = base + Math.min(3.8, n.degree * 0.65)
  }

  return { nodes, edges, hasNewNode }
}

const SLIDER_ROW_STYLE: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '3px',
}

const SLIDER_LABEL_STYLE: CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  fontSize: '11px',
  color: '#cbd5e1',
}

export function LearnGraph(props: LearnGraphProps): ReactNode {
  const { mode, nodes: rawNodes, focusNodeId, threads, labelFontSize = 11, challengeTargets, onSelectFocus } = props
  const [showForces, setShowForces] = useState(false)
  const [forces, setForces] = useState<ForceConfig>(DEFAULT_FORCES)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const positionsRef = useRef<Map<string, { x: number; y: number }>>(new Map())
  const pinnedRef = useRef<Map<string, { x: number; y: number }>>(new Map())
  const forcesRef = useRef<ForceConfig>(DEFAULT_FORCES)
  forcesRef.current = forces

  const alphaRef = useRef<number>(1.0)
  const alphaTargetRef = useRef<number>(0)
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

  const updateForce = <K extends keyof ForceConfig>(key: K, value: ForceConfig[K]): void => {
    setForces(prev => ({ ...prev, [key]: value }))
    alphaRef.current = Math.max(alphaRef.current, 0.45)
  }

  const resetForces = (): void => {
    setForces(DEFAULT_FORCES)
    pinnedRef.current.clear()
    for (const n of simRef.current.nodes) {
      n.fx = undefined
      n.fy = undefined
    }
    alphaRef.current = 0.9
    alphaTargetRef.current = 0
  }

  // Rebuild graph structure whenever data or mode changes, preserving settled & pinned coords.
  useEffect(() => {
    const next = buildGraph(mode, rawNodes, threads, focusNodeId, positionsRef.current, pinnedRef.current)
    const topoKey = `${mode}:${next.nodes.length}:${next.edges.length}`
    if (next.hasNewNode) {
      // Pre-warm fresh topologies silently so the star map opens gracefully formed.
      let warmAlpha = 1.0
      for (let i = 0; i < 45; i += 1) {
        stepD3Force(next.nodes, next.edges, warmAlpha, forcesRef.current)
        warmAlpha += (0 - warmAlpha) * ALPHA_DECAY
      }
      alphaRef.current = Math.max(alphaRef.current, warmAlpha)
    } else if (topoKey !== topologyKeyRef.current) {
      alphaRef.current = Math.max(alphaRef.current, 0.55)
    }
    topologyKeyRef.current = topoKey

    const now = performance.now()
    for (const n of next.nodes) {
      if (n.isThread) continue
      const prevColor = prevColorsRef.current.get(n.id)
      if (prevColor !== undefined && prevColor !== n.color) {
        pulseRef.current.set(n.id, { color: n.color, startMs: now })
      }
      prevColorsRef.current.set(n.id, n.color)
    }
    simRef.current = { nodes: next.nodes, edges: next.edges }
  }, [mode, rawNodes, threads, focusNodeId])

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
        const d = Math.hypot(wx - n.x, wy - n.y)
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
        hit.fx = hit.x
        hit.fy = hit.y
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
        if (dist > 3) {
          dragged.moved = true
          alphaTargetRef.current = 0.3
          alphaRef.current = Math.max(alphaRef.current, 0.35)
        }
        dragged.node.fx = world.x
        dragged.node.fy = world.y
        dragged.node.x = world.x
        dragged.node.y = world.y
        dragged.node.vx = 0
        dragged.node.vy = 0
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
        alphaTargetRef.current = 0
        if (!dragged.moved) {
          if (!pinnedRef.current.has(dragged.node.id)) {
            dragged.node.fx = undefined
            dragged.node.fy = undefined
          }
          onSelectFocusRef.current(dragged.node.nodeRef?.id ?? dragged.node.id)
        } else if (forcesRef.current.pinOnDrag) {
          dragged.node.fx = dragged.node.x
          dragged.node.fy = dragged.node.y
          pinnedRef.current.set(dragged.node.id, { x: dragged.node.x, y: dragged.node.y })
        } else {
          // Authentic Obsidian elastic release: node settles naturally back with connected neighbors.
          dragged.node.fx = undefined
          dragged.node.fy = undefined
          pinnedRef.current.delete(dragged.node.id)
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
      if (hit !== null && pinnedRef.current.has(hit.id)) {
        e.preventDefault()
        pinnedRef.current.delete(hit.id)
        hit.fx = undefined
        hit.fy = undefined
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

      // Exact d3-force alpha cooling loop.
      const target = alphaTargetRef.current
      if (alphaRef.current >= ALPHA_MIN || target > 0) {
        alphaRef.current += (target - alphaRef.current) * ALPHA_DECAY
        stepD3Force(nodes, edges, alphaRef.current, forcesRef.current)
      }

      for (const n of nodes) {
        positionsRef.current.set(n.id, { x: n.x, y: n.y })
      }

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

      // Smoothly lerp node dimming opacity (~120ms feel).
      for (const n of nodes) {
        const isNeighbor = hovered !== null && neighborIds.has(n.id)
        const inChallenge = !hasChallenge || challengeSet.has(n.id)
        const want = (hovered !== null && !isNeighbor) ? 0.25 : (!inChallenge ? 0.35 : 1)
        n.dimAlpha += (want - n.dimAlpha) * 0.22
      }

      for (const edge of edges) {
        const isActive = hovered !== null
          && (edge.source.id === hovered.id || edge.target.id === hovered.id)
        const isFocusEdge = edge.source.isFocus || edge.target.isFocus
        const inChallenge = !hasChallenge || (challengeSet.has(edge.source.id) && challengeSet.has(edge.target.id))
        const edgeOpacity = Math.min(edge.source.dimAlpha, edge.target.dimAlpha)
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
          ctx.strokeStyle = isSys ? 'rgba(96, 165, 250, 0.48)' : 'rgba(168, 85, 247, 0.46)'
          ctx.lineWidth = 1.15 / scale
          ctx.globalAlpha = 0.9 * edgeOpacity
        } else {
          ctx.strokeStyle = edge.kind === 'contrast'
            ? COLORS.edgeContrast
            : edge.kind === 'thread'
              ? COLORS.edgeThread
              : COLORS.edgeDefault
          ctx.lineWidth = 0.85 / scale
          ctx.globalAlpha = 0.85 * edgeOpacity
        }
        ctx.stroke()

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

      const baseFontSize = fontSizeRef.current
      ctx.font = `500 ${Math.max(8, baseFontSize / Math.sqrt(scale))}px ${FONT}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'top'
      for (const n of nodes) {
        const isHovered = hovered?.id === n.id
        const isPinned = pinnedRef.current.has(n.id)
        const radius = isHovered ? n.r * 1.28 : n.r
        const fillColor = isHovered ? (isSys ? COLORS.focusRingSys : COLORS.highlightNode) : n.color

        ctx.globalAlpha = n.dimAlpha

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
        } else if (isPinned) {
          ctx.beginPath()
          ctx.arc(n.x, n.y, radius + 2.5 / scale, 0, Math.PI * 2)
          ctx.strokeStyle = 'rgba(226,232,240,0.42)'
          ctx.lineWidth = 1 / scale
          ctx.stroke()
        }

        ctx.beginPath()
        ctx.arc(n.x, n.y, radius, 0, Math.PI * 2)
        ctx.fillStyle = fillColor
        ctx.fill()

        // Smooth Obsidian zoom text-fade.
        const labelZoomAlpha = (isHovered || n.isFocus)
          ? 1
          : (scale < 0.52 ? Math.max(0, (scale - 0.34) / 0.18) : 1)
        if (labelZoomAlpha > 0.02) {
          ctx.save()
          ctx.globalAlpha = n.dimAlpha * labelZoomAlpha
          ctx.fillStyle = isHovered ? COLORS.labelBright : (n.dimAlpha < 0.5 ? COLORS.labelDim : COLORS.label)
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

      <button
        type="button"
        onClick={() => { setShowForces(v => !v) }}
        title="力场参数设置（向心力 / 排斥力 / 链接力 / 链接距离）"
        style={{
          position: 'absolute',
          top: '8px',
          right: '8px',
          padding: '3px 8px',
          borderRadius: '6px',
          border: '1px solid rgba(255,255,255,0.12)',
          background: showForces ? 'rgba(96,165,250,0.22)' : 'rgba(20,22,28,0.72)',
          color: showForces ? '#e2e8f0' : '#94a3b8',
          fontSize: '11px',
          lineHeight: '15px',
          cursor: 'pointer',
          backdropFilter: 'blur(6px)',
          zIndex: 3,
        }}
      >
        力场
      </button>

      {showForces && (
        <div
          style={{
            position: 'absolute',
            top: '34px',
            right: '8px',
            width: '188px',
            padding: '10px',
            borderRadius: '8px',
            border: '1px solid rgba(255,255,255,0.12)',
            background: 'rgba(18,20,26,0.92)',
            backdropFilter: 'blur(8px)',
            boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            zIndex: 3,
          }}
        >
          <label style={SLIDER_ROW_STYLE}>
            <span style={SLIDER_LABEL_STYLE}>
              <span>向心力</span>
              <span>{forces.centerForce.toFixed(3)}</span>
            </span>
            <input
              type="range"
              min={0.01}
              max={0.2}
              step={0.005}
              value={forces.centerForce}
              onChange={(e) => { updateForce('centerForce', Number(e.target.value)) }}
              style={{ width: '100%', accentColor: '#60a5fa' }}
            />
          </label>
          <label style={SLIDER_ROW_STYLE}>
            <span style={SLIDER_LABEL_STYLE}>
              <span>排斥力</span>
              <span>{Math.round(forces.repelForce)}</span>
            </span>
            <input
              type="range"
              min={60}
              max={520}
              step={10}
              value={forces.repelForce}
              onChange={(e) => { updateForce('repelForce', Number(e.target.value)) }}
              style={{ width: '100%', accentColor: '#60a5fa' }}
            />
          </label>
          <label style={SLIDER_ROW_STYLE}>
            <span style={SLIDER_LABEL_STYLE}>
              <span>链接力</span>
              <span>{forces.linkForce.toFixed(2)}</span>
            </span>
            <input
              type="range"
              min={0.1}
              max={1.2}
              step={0.02}
              value={forces.linkForce}
              onChange={(e) => { updateForce('linkForce', Number(e.target.value)) }}
              style={{ width: '100%', accentColor: '#60a5fa' }}
            />
          </label>
          <label style={SLIDER_ROW_STYLE}>
            <span style={SLIDER_LABEL_STYLE}>
              <span>链接距离</span>
              <span>{Math.round(forces.linkDistance)}</span>
            </span>
            <input
              type="range"
              min={45}
              max={180}
              step={5}
              value={forces.linkDistance}
              onChange={(e) => { updateForce('linkDistance', Number(e.target.value)) }}
              style={{ width: '100%', accentColor: '#60a5fa' }}
            />
          </label>
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '6px',
              fontSize: '11px',
              color: '#cbd5e1',
              cursor: 'pointer',
            }}
          >
            <span>拖动后固定节点</span>
            <input
              type="checkbox"
              checked={forces.pinOnDrag}
              onChange={(e) => { updateForce('pinOnDrag', e.target.checked) }}
              style={{ accentColor: '#60a5fa' }}
            />
          </label>
          <button
            type="button"
            onClick={resetForces}
            style={{
              padding: '4px 8px',
              borderRadius: '6px',
              border: '1px solid rgba(255,255,255,0.12)',
              background: 'rgba(255,255,255,0.06)',
              color: '#e2e8f0',
              fontSize: '11px',
              cursor: 'pointer',
            }}
          >
            重置力场与位置
          </button>
        </div>
      )}
    </div>
  )
}
