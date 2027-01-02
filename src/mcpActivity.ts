/**
 * Live collapsible MCP tool-call timeline card for gemini.google.com.
 * Polls local `http://127.0.0.1:8787/api/mcp-activity` via background worker
 * and renders a clean Antigravity-style expandable call summary in the chat flow.
 */
import { isGenerating } from './adapter.ts'

export interface McpActivityItem {
  id: number
  tool: string
  summary: string
  status: 'running' | 'done' | 'error'
  startedAt: number
  durationMs: number | null
  meta: string
  detail: string
}

const STYLE_ID = 'lh-mcp-timeline-style'
const CARD_ID = 'lh-mcp-timeline'

const TIMELINE_CSS = `
#${CARD_ID} {
  display: block; flex: 0 0 auto; align-self: stretch; justify-self: stretch;
  width: auto; max-width: 100%;
  margin-top: 0 !important; margin-bottom: 10px !important;
  padding: 0 !important; border-radius: 10px; clear: both;
  color: #cbd5e1;
  font: 12.5px/1.45 "Google Sans", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
  box-sizing: border-box !important;
}
.lh-mt-head {
  display: inline-flex; align-items: center; gap: 6px; margin: 0 !important; padding: 3px 0 !important;
  border: 0; border-radius: 7px; background: transparent; color: #9aa0a6;
  font: inherit; font-size: 12.5px; cursor: pointer;
}
.lh-mt-head:hover { color: #e3e3e3; }
.lh-mt-pulse {
  width: 7px; height: 7px; border-radius: 50%; background: #60a5fa;
  box-shadow: 0 0 0 0 rgba(96,165,250,0.6); animation: lh-mt-pulse 1.2s infinite;
}
@keyframes lh-mt-pulse {
  0% { box-shadow: 0 0 0 0 rgba(96,165,250,0.55); }
  70% { box-shadow: 0 0 0 6px rgba(96,165,250,0); }
  100% { box-shadow: 0 0 0 0 rgba(96,165,250,0); }
}
.lh-mt-list {
  display: flex; flex-direction: column; gap: 2px; margin-top: 4px;
  padding-left: 0;
}
.lh-mt-row {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  width: 100%; box-sizing: border-box; margin: 0 !important; padding: 4px 0 !important; border-radius: 7px;
  border: 0; background: transparent; color: #cbd5e1; font: inherit; text-align: left; cursor: pointer;
}
.lh-mt-row:hover { background: rgba(255,255,255,0.05); }
.lh-mt-left { display: inline-flex; align-items: center; gap: 7px; min-width: 0; flex: 1 1 auto; }
.lh-mt-icon { width: 13px; text-align: center; flex: none; font-size: 11px; }
.lh-mt-icon.done { color: #4ade80; }
.lh-mt-icon.error { color: #f87171; }
.lh-mt-icon.running { color: #60a5fa; }
.lh-mt-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #e3e3e3; }
.lh-mt-right { display: inline-flex; align-items: center; gap: 10px; flex: none; font-size: 11.5px; color: #8e918f; }
.lh-mt-detail {
  margin: 2px 8px 4px 26px; padding: 6px 8px; border-radius: 6px;
  background: rgba(255,255,255,0.035); border: 1px solid rgba(255,255,255,0.07);
  color: #9aa0a6; font: 11px/1.45 ui-monospace, SFMono-Regular, Consolas, monospace;
  white-space: pre-wrap; word-break: break-word; max-height: 120px; overflow-y: auto;
}
`

function formatMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '…'
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = TIMELINE_CSS
  document.documentElement.appendChild(style)
}

const MARKDOWN_COL_SELECTORS = [
  '.markdown-main-panel',
  'message-content .markdown',
  '.markdown',
] as const
const FALLBACK_CONTAINERS = [
  '.response-content',
  'message-content',
  '.response-container-content',
  '.presented-response-container',
  '.response-container',
] as const
const PRIMARY_TEXT_BLOCK_SELECTOR = 'p, h1, h2, h3, h4'
const FALLBACK_TEXT_BLOCK_SELECTOR = 'ul, ol, pre, blockquote'
const THOUGHT_CLASS_RE = /\b(thoughts?-container|thoughts?-content|thoughts?-panel|thoughts?-wrapper|thoughts?-body|thought-block|model-thoughts)\b/i

interface ContentBox {
  left: number
  right: number
  width: number
}

interface MountTarget {
  parent: HTMLElement
  before: Node | null
  isTextColumn: boolean
  textCol: HTMLElement | null
}

function isInsideThoughts(el: HTMLElement, resp: HTMLElement): boolean {
  let cur: HTMLElement | null = el
  while (cur && cur !== resp) {
    if (cur.tagName.toLowerCase() === 'model-thoughts') return true
    if (typeof cur.className === 'string' && THOUGHT_CLASS_RE.test(cur.className)) return true
    const testId = cur.getAttribute('data-test-id') ?? ''
    if (/thought/i.test(testId) && !/response/i.test(testId)) return true
    cur = cur.parentElement
  }
  return false
}

function getContentBox(el: HTMLElement): ContentBox {
  const r = el.getBoundingClientRect()
  const cs = getComputedStyle(el)
  const bl = parseFloat(cs.borderLeftWidth) || 0
  const br = parseFloat(cs.borderRightWidth) || 0
  const pl = parseFloat(cs.paddingLeft) || 0
  const pr = parseFloat(cs.paddingRight) || 0
  const left = r.left + bl + pl
  const right = r.right - br - pr
  return { left, right, width: Math.max(0, right - left) }
}

function isVerticalBlock(el: HTMLElement): boolean {
  const cs = getComputedStyle(el)
  const isRowFlex = cs.display.includes('flex') && cs.flexDirection !== 'column'
  const isInline = cs.display.startsWith('inline')
  return !isRowFlex && !isInline
}

function findDirectTextBlock(col: HTMLElement, resp: HTMLElement | null): HTMLElement | null {
  for (const sel of [PRIMARY_TEXT_BLOCK_SELECTOR, FALLBACK_TEXT_BLOCK_SELECTOR] as const) {
    const blocks = col.querySelectorAll<HTMLElement>(sel)
    for (const blk of blocks) {
      if (blk.closest(`#${CARD_ID}`)) continue
      if (resp && isInsideThoughts(blk, resp)) continue
      const r = blk.getBoundingClientRect()
      if (r.width > 40 && r.height > 0) return blk
    }
  }
  return null
}

const LAST_INSETS_KEY = 'lh_mcp_last_insets'

interface CachedInsets {
  insetL: number
  insetR: number
}

interface ReferenceBox {
  box: ContentBox
  alreadyInset: boolean
}

function loadCachedInsets(): CachedInsets | null {
  try {
    const raw = sessionStorage.getItem(LAST_INSETS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<CachedInsets>
    if (
      typeof parsed?.insetL === 'number' && Number.isFinite(parsed.insetL) && parsed.insetL >= 0 && parsed.insetL <= 200
      && typeof parsed?.insetR === 'number' && Number.isFinite(parsed.insetR) && parsed.insetR >= 0 && parsed.insetR <= 200
    ) {
      return { insetL: Math.round(parsed.insetL), insetR: Math.round(parsed.insetR) }
    }
  } catch { /* ignore */ }
  return null
}

let lastKnownInsets: CachedInsets | null = loadCachedInsets()

function saveCachedInsets(insetL: number, insetR: number): void {
  const next = { insetL: Math.max(0, Math.round(insetL)), insetR: Math.max(0, Math.round(insetR)) }
  if (lastKnownInsets && lastKnownInsets.insetL === next.insetL && lastKnownInsets.insetR === next.insetR) return
  lastKnownInsets = next
  try { sessionStorage.setItem(LAST_INSETS_KEY, JSON.stringify(next)) } catch { /* ignore */ }
}

function getFallbackInsets(resp: HTMLElement | null, parentWidth: number): CachedInsets {
  const maxInset = Math.max(0, Math.round(parentWidth * 0.35))
  const base = lastKnownInsets
    ?? (resp?.classList.contains('enable-lr26-response-chrome-updates') ? { insetL: 24, insetR: 24 } : { insetL: 0, insetR: 0 })
  return {
    insetL: Math.min(Math.max(0, base.insetL), maxInset),
    insetR: Math.min(Math.max(0, base.insetR), maxInset),
  }
}

function measureColumnInsets(
  col: HTMLElement | null,
  parentBox: ContentBox,
  allResps: HTMLElement[],
): { insetL: number; insetR: number; fromLiveBlock: boolean } {
  const maxInset = Math.max(0, Math.round(parentBox.width * 0.35))
  const clamp = (val: number): number => (val > 1 ? Math.min(val, maxInset) : 0)

  if (col) {
    const resp = col.closest<HTMLElement>('model-response, [data-message-author-role="model"]')
    const blk = findDirectTextBlock(col, resp)
    if (blk) {
      const blkBox = getContentBox(blk)
      if (blkBox.width > 40) {
        const rawL = Math.round(blkBox.left - parentBox.left)
        const rawR = Math.round(parentBox.right - blkBox.right)
        const insetL = clamp(rawL)
        const insetR = clamp(rawR)
        saveCachedInsets(insetL, insetR)
        return { insetL, insetR, fromLiveBlock: true }
      }
    }
  }

  for (let i = allResps.length - 2; i >= 0; i -= 1) {
    const prevResp = allResps[i]
    if (!prevResp) continue
    const prevCol = findResponseMarkdownCol(prevResp)
    if (!prevCol) continue
    const prevBlk = findDirectTextBlock(prevCol, prevResp)
    if (!prevBlk) continue
    const prevColBox = getContentBox(prevCol)
    const prevBlkBox = getContentBox(prevBlk)
    if (prevBlkBox.width > 40) {
      const rawL = Math.round(prevBlkBox.left - prevColBox.left)
      const rawR = Math.round(prevColBox.right - prevBlkBox.right)
      return { insetL: clamp(rawL), insetR: clamp(rawR), fromLiveBlock: false }
    }
  }

  const lastResp = allResps[allResps.length - 1] ?? null
  const fb = getFallbackInsets(lastResp, parentBox.width)
  return { insetL: fb.insetL, insetR: fb.insetR, fromLiveBlock: false }
}

function findResponseMarkdownCol(resp: HTMLElement): HTMLElement | null {
  for (const sel of MARKDOWN_COL_SELECTORS) {
    const matches = resp.querySelectorAll<HTMLElement>(sel)
    for (const el of matches) {
      if (isInsideThoughts(el, resp)) continue
      if (el.closest(`#${CARD_ID}`)) continue
      if (!isVerticalBlock(el)) continue
      if (getContentBox(el).width <= 40) continue
      return el
    }
  }
  // Tier 2: class-agnostic structural fallback via the first visible text block.
  const firstBlk = findDirectTextBlock(resp, resp)
  if (!firstBlk) return null
  const respWidth = resp.getBoundingClientRect().width
  let fallbackAncestor: HTMLElement | null = null
  let cur = firstBlk.parentElement
  while (cur && cur !== resp) {
    if (!isInsideThoughts(cur, resp) && !cur.closest(`#${CARD_ID}`) && isVerticalBlock(cur)) {
      const box = getContentBox(cur)
      if (box.width > 40) {
        if (box.width < respWidth - 4) return cur
        if (!fallbackAncestor) fallbackAncestor = cur
      }
    }
    cur = cur.parentElement
  }
  return fallbackAncestor
}

function findMountTarget(): MountTarget | null {
  const responses = document.querySelectorAll<HTMLElement>('model-response, [data-message-author-role="model"]')
  const lastResp = responses[responses.length - 1]
  if (!lastResp) return null

  const col = findResponseMarkdownCol(lastResp)
  if (col) {
    const colBox = getContentBox(col)
    let child: HTMLElement = col
    let p = col.parentElement
    for (let depth = 0; depth < 4 && p && p !== lastResp; depth += 1) {
      if (isVerticalBlock(p)) {
        const parentBox = getContentBox(p)
        if (Math.abs(parentBox.left - colBox.left) <= 2 && Math.abs(parentBox.width - colBox.width) <= 2) {
          return { parent: p, before: child, isTextColumn: true, textCol: col }
        }
        break
      }
      child = p
      p = p.parentElement
    }
    return { parent: col, before: col.firstChild, isTextColumn: true, textCol: col }
  }

  // Pre-text fallback: search candidate containers sequentially (never comma-joined querySelector).
  for (const sel of FALLBACK_CONTAINERS) {
    const matches = lastResp.querySelectorAll<HTMLElement>(sel)
    for (const el of matches) {
      if (isInsideThoughts(el, lastResp)) continue
      if (el.closest(`#${CARD_ID}`)) continue
      if (!isVerticalBlock(el)) continue
      if (getContentBox(el).width <= 40) continue
      return { parent: el, before: el.firstChild, isTextColumn: false, textCol: null }
    }
  }
  return { parent: lastResp, before: lastResp.firstChild, isTextColumn: false, textCol: null }
}

function findReferenceTextBox(allResps: HTMLElement[], targetParent: HTMLElement): ReferenceBox | null {
  const parentBox = getContentBox(targetParent)
  for (let i = allResps.length - 2; i >= 0; i -= 1) {
    const prevResp = allResps[i]
    if (!prevResp) continue
    const prevCol = findResponseMarkdownCol(prevResp)
    if (!prevCol) continue
    const colBox = getContentBox(prevCol)
    const blk = findDirectTextBlock(prevCol, prevResp)
    if (blk) {
      const blkBox = getContentBox(blk)
      if (blkBox.width > 40 && (blkBox.left - colBox.left > 1 || colBox.right - blkBox.right > 1)) {
        return { box: blkBox, alreadyInset: true }
      }
    }
    return { box: colBox, alreadyInset: false }
  }
  const lastResp = allResps[allResps.length - 1]
  if (lastResp) {
    for (const sel of [
      'model-thoughts',
      '.response-content',
      'message-content',
      '.response-container-content',
      '.presented-response-container',
      '.response-container',
    ] as const) {
      const el = lastResp.querySelector<HTMLElement>(sel)
      if (!el || el.closest(`#${CARD_ID}`)) continue
      const box = getContentBox(el)
      if (box.width > 120 && box.width < parentBox.width - 4) {
        return { box, alreadyInset: false }
      }
    }
  }
  // Turn-1 page-level centered column fallback when targetParent spans the full viewport.
  for (const sel of ['.conversation-container', 'user-query'] as const) {
    const nodes = document.querySelectorAll<HTMLElement>(sel)
    const el = nodes[nodes.length - 1]
    if (!el) continue
    const box = getContentBox(el)
    if (box.width > 280 && box.width < parentBox.width - 20) {
      return { box, alreadyInset: false }
    }
  }
  for (const sel of ['.text-input-field', 'fieldset', '.input-area-container', 'input-area-v2', '.input-area'] as const) {
    const el = document.querySelector<HTMLElement>(sel)
    if (!el) continue
    const r = el.getBoundingClientRect()
    if (r.width > 280 && r.width < parentBox.width - 20) {
      return { box: { left: r.left, right: r.right, width: r.width }, alreadyInset: true }
    }
  }
  return null
}

let initialized = false

export function initMcpActivityTimeline(): void {
  if (initialized) return
  initialized = true
  ensureStyle()

  let collapsed = false
  let expandedItemId: number | null = null
  // Start from "now" so refreshing an old chat never dumps previous turns' historical MCP calls.
  let sessionStartMs = Date.now()
  let lastItems: McpActivityItem[] = []
  let lastRenderSig = ''
  let pollTimer: number | undefined
  let alignRaf = 0
  let renderRaf = 0
  let lockedOnLiveTextBlock = false
  let observedParent: HTMLElement | null = null
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { scheduleAlignSync() }) : null

  const ensureObservedParent = (parent: HTMLElement): void => {
    if (!ro || parent === observedParent) return
    if (observedParent) ro.unobserve(observedParent)
    observedParent = parent
    ro.observe(parent)
  }

  const hasVisibleItems = (): boolean =>
    lastItems.some(it => it.startedAt >= sessionStartMs - 100 || it.status === 'running')

  const applyAlignment = (card: HTMLElement, target: MountTarget): void => {
    ensureObservedParent(target.parent)
    const desiredBefore = target.before && target.before.parentNode === target.parent
      ? target.before
      : target.parent.firstChild
    if (desiredBefore !== card && (card.parentElement !== target.parent || card.nextSibling !== desiredBefore)) {
      target.parent.insertBefore(card, desiredBefore)
    }

    const allResps = Array.from(document.querySelectorAll<HTMLElement>('model-response, [data-message-author-role="model"]'))
    const parentBox = getContentBox(target.parent)

    const setStyle = (prop: 'alignSelf' | 'justifySelf' | 'width' | 'maxWidth' | 'marginLeft' | 'marginRight', val: string): void => {
      if (card.style[prop] !== val) card.style[prop] = val
    }

    if (target.isTextColumn) {
      const insets = measureColumnInsets(target.textCol, parentBox, allResps)
      lockedOnLiveTextBlock = insets.fromLiveBlock
      setStyle('alignSelf', 'stretch')
      setStyle('justifySelf', 'stretch')
      setStyle('width', 'auto')
      setStyle('maxWidth', '100%')
      setStyle('marginLeft', `${insets.insetL}px`)
      setStyle('marginRight', `${insets.insetR}px`)
      return
    }

    lockedOnLiveTextBlock = false
    // Outer fallback: align strictly against content-box coordinates of the reference text column.
    const lastResp = allResps[allResps.length - 1] ?? null
    const ref = findReferenceTextBox(allResps, target.parent)
    if (ref && ref.box.width > 40 && parentBox.width > 40) {
      const fb = ref.alreadyInset ? { insetL: 0, insetR: 0 } : getFallbackInsets(lastResp, ref.box.width)
      const effLeft = ref.box.left + fb.insetL
      const effWidth = Math.max(40, ref.box.width - fb.insetL - fb.insetR)
      const leftOffset = Math.max(0, Math.round(effLeft - parentBox.left))
      const maxAvail = Math.max(40, Math.round(parentBox.width - leftOffset))
      const colWidth = Math.min(Math.round(effWidth), maxAvail)
      setStyle('alignSelf', 'flex-start')
      setStyle('justifySelf', 'start')
      setStyle('marginLeft', `${leftOffset}px`)
      setStyle('marginRight', '0px')
      setStyle('width', `${colWidth}px`)
      setStyle('maxWidth', '100%')
    } else {
      const fb = getFallbackInsets(lastResp, parentBox.width)
      setStyle('alignSelf', 'stretch')
      setStyle('justifySelf', 'stretch')
      setStyle('marginLeft', `${fb.insetL}px`)
      setStyle('marginRight', `${fb.insetR}px`)
      setStyle('width', 'auto')
      setStyle('maxWidth', '100%')
    }
  }

  const syncAlignmentOnly = (): void => {
    const card = document.getElementById(CARD_ID)
    if (!card) return
    const target = findMountTarget()
    if (!target) return
    applyAlignment(card, target)
  }

  const scheduleAlignSync = (): void => {
    if (alignRaf) return
    alignRaf = requestAnimationFrame(() => {
      alignRaf = 0
      syncAlignmentOnly()
    })
  }

  const scheduleRenderSync = (): void => {
    if (renderRaf) return
    renderRaf = requestAnimationFrame(() => {
      renderRaf = 0
      render()
    })
  }

  const render = (): void => {
    const visible = lastItems.filter(it => it.startedAt >= sessionStartMs - 100 || it.status === 'running')
    const existing = document.getElementById(CARD_ID)
    if (visible.length === 0) {
      lastRenderSig = ''
      existing?.remove()
      return
    }
    const target = findMountTarget()
    if (!target) return
    let card = existing
    if (!card) {
      card = document.createElement('div')
      card.id = CARD_ID
    }
    applyAlignment(card, target)

    const running = visible.some(i => i.status === 'running')
    const sig = `${visible.map(v => `${v.id}:${v.status}:${v.meta}:${v.durationMs ?? ''}`).join('|')}|${collapsed ? 1 : 0}|${expandedItemId ?? ''}|${running ? 1 : 0}`
    if (sig === lastRenderSig && card.childElementCount > 0) return
    lastRenderSig = sig

    const totalMs = visible.reduce((sum, i) => sum + (i.durationMs ?? (Date.now() - i.startedAt)), 0)
    const toolNames = [...new Set(visible.map(i => i.tool))].slice(0, 3).join('、')

    card.innerHTML = ''
    const head = document.createElement('button')
    head.type = 'button'
    head.className = 'lh-mt-head'
    if (running) {
      const pulse = document.createElement('span')
      pulse.className = 'lh-mt-pulse'
      head.appendChild(pulse)
    }
    const headTxt = document.createElement('span')
    headTxt.textContent = `调用 ${visible.length} 个工具 · ${toolNames}  ${formatMs(totalMs)} ${collapsed ? '▸' : '⌄'}`
    head.appendChild(headTxt)
    head.onclick = () => { collapsed = !collapsed; lastRenderSig = ''; render() }
    card.appendChild(head)

    if (collapsed) return
    const list = document.createElement('div')
    list.className = 'lh-mt-list'
    for (const item of visible) {
      const row = document.createElement('button')
      row.type = 'button'
      row.className = 'lh-mt-row'

      const left = document.createElement('span')
      left.className = 'lh-mt-left'
      const icon = document.createElement('span')
      icon.className = `lh-mt-icon ${item.status}`
      icon.textContent = item.status === 'running' ? '●' : (item.status === 'error' ? '✕' : '✓')
      const lbl = document.createElement('span')
      lbl.className = 'lh-mt-label'
      lbl.textContent = item.summary ? `${item.tool} · ${item.summary}` : item.tool
      left.append(icon, lbl)

      const right = document.createElement('span')
      right.className = 'lh-mt-right'
      if (item.meta) {
        const meta = document.createElement('span')
        meta.textContent = item.meta
        right.appendChild(meta)
      }
      const dur = document.createElement('span')
      dur.textContent = `${formatMs(item.durationMs)} ›`
      right.appendChild(dur)

      row.append(left, right)
      row.onclick = () => {
        expandedItemId = expandedItemId === item.id ? null : item.id
        lastRenderSig = ''
        render()
      }
      list.appendChild(row)

      if (expandedItemId === item.id && item.detail) {
        const detail = document.createElement('div')
        detail.className = 'lh-mt-detail'
        detail.textContent = item.detail
        list.appendChild(detail)
      }
    }
    card.appendChild(list)
  }

  const poll = async (): Promise<void> => {
    const resps = document.querySelectorAll('model-response, [data-message-author-role="model"]')
    const lastRespText = resps[resps.length - 1]?.textContent ?? ''
    const active = isGenerating() || lastRespText.includes('正在连接 Gemini Local Mcp')
    if (active && sessionStartMs === 0) {
      sessionStartMs = Date.now()
      collapsed = false
      expandedItemId = null
      lastRenderSig = ''
    }
    try {
      const res = await chrome.runtime.sendMessage({ type: 'MCP_ACTIVITY' }) as { ok?: boolean; items?: McpActivityItem[] }
      if (res?.ok && Array.isArray(res.items)) {
        lastItems = res.items
        if (sessionStartMs === 0 && lastItems.some(i => i.status === 'running')) {
          sessionStartMs = Date.now()
        }
        render()
      }
    } catch { /* ignore extension reload */ }

    const delay = active || lastItems.some(i => i.status === 'running') ? 500 : 2500
    pollTimer = window.setTimeout(() => { void poll() }, delay)
  }

  const resetTurn = (): void => {
    sessionStartMs = Date.now() - 100
    expandedItemId = null
    lockedOnLiveTextBlock = false
    lastRenderSig = ''
  }

  // Keep fallback alignment locked instantaneously during Alt-drawer transitions & window resizes.
  let transitionRaf = 0
  const trackTransitionAlignment = (): void => {
    if (transitionRaf) cancelAnimationFrame(transitionRaf)
    const start = performance.now()
    const step = (): void => {
      syncAlignmentOnly()
      if (performance.now() - start < 260) {
        transitionRaf = requestAnimationFrame(step)
      } else {
        transitionRaf = 0
      }
    }
    transitionRaf = requestAnimationFrame(step)
  }

  if (ro) {
    if (document.body) ro.observe(document.body)
    else ro.observe(document.documentElement)
  }
  window.addEventListener('resize', scheduleAlignSync)
  window.addEventListener('lh-drawer-layout', trackTransitionAlignment)
  const hasModelResponseMutation = (list: MutationRecord[]): boolean => {
    for (const m of list) {
      for (const n of m.addedNodes) {
        if (n instanceof Element && (n.matches('model-response, [data-message-author-role="model"]') || n.querySelector('model-response, [data-message-author-role="model"]'))) {
          return true
        }
      }
      for (const n of m.removedNodes) {
        if (n instanceof Element && (n.matches('model-response, [data-message-author-role="model"]') || n.querySelector('model-response, [data-message-author-role="model"]'))) {
          return true
        }
      }
    }
    return false
  }

  const domMo = new MutationObserver((mutations) => {
    const card = document.getElementById(CARD_ID)
    if (!card) {
      if (hasVisibleItems()) scheduleRenderSync()
      return
    }
    if (card.isConnected && lockedOnLiveTextBlock && card.parentElement && !card.parentElement.matches('.markdown-main-panel, .markdown')) {
      const parentMutated = mutations.some(m => m.target === card.parentElement)
      if (!parentMutated && !hasModelResponseMutation(mutations)) return
    }
    scheduleAlignSync()
  })
  domMo.observe(document.documentElement, { childList: true, subtree: true })

  // Reset timeline marker on ANY turn start (Enter, send click, lh-ask option, skip, quiz pill).
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) resetTurn()
  }, true)
  window.addEventListener('lh-mcp-reset-turn', resetTurn)

  if (pollTimer === undefined) void poll()
}
