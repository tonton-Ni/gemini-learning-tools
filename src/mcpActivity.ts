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
  display: block; flex: 0 0 auto; width: 100%; max-width: 100%;
  margin-top: 0 !important; margin-bottom: 10px !important; margin-right: 0 !important;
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
const THOUGHT_EXCLUDE_SELECTOR = 'model-thoughts, .thoughts-container, .thought-panel, [class*="thought"]'

function isVerticalBlock(el: HTMLElement): boolean {
  const cs = getComputedStyle(el)
  const isRowFlex = cs.display.includes('flex') && cs.flexDirection !== 'column'
  const isInline = cs.display.startsWith('inline')
  return !isRowFlex && !isInline
}

function findResponseMarkdownCol(resp: HTMLElement): HTMLElement | null {
  for (const sel of MARKDOWN_COL_SELECTORS) {
    const matches = resp.querySelectorAll<HTMLElement>(sel)
    for (const el of matches) {
      if (el.closest(THOUGHT_EXCLUDE_SELECTOR)) continue
      if (el.closest(`#${CARD_ID}`)) continue
      if (!isVerticalBlock(el)) continue
      if (el.getBoundingClientRect().width <= 40) continue
      return el
    }
  }
  return null
}

function findMountTarget(): { parent: HTMLElement; before: Node | null; isTextColumn: boolean } | null {
  const responses = document.querySelectorAll<HTMLElement>('model-response, [data-message-author-role="model"]')
  const lastResp = responses[responses.length - 1]
  if (!lastResp) return null

  // Strict priority search ensures we mount directly inside `.markdown-main-panel`
  // instead of an outer inline `<message-content>` or `<model-thoughts>` box.
  const col = findResponseMarkdownCol(lastResp)
  if (col) {
    return { parent: col, before: col.firstChild, isTextColumn: true }
  }

  // Fallback before markdown mounts: pick a vertical block container so we never
  // push Gemini's `❄️ 正在连接 Gemini Local Mcp` row sideways inside a horizontal flex row.
  let inner = lastResp.querySelector<HTMLElement>('.response-content, .response-container-content')
  while (inner && inner !== lastResp) {
    if (isVerticalBlock(inner)) {
      return { parent: inner, before: inner.firstChild, isTextColumn: false }
    }
    inner = inner.parentElement
  }
  return { parent: lastResp, before: lastResp.firstChild, isTextColumn: false }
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

  const applyAlignment = (card: HTMLElement, target: { parent: HTMLElement; before: Node | null; isTextColumn: boolean }): void => {
    if (card.parentElement !== target.parent) {
      target.parent.insertBefore(card, target.before)
    }
    if (target.isTextColumn) {
      // Pure CSS block alignment inside the exact text column: zero JS lag & zero oscillation.
      card.style.marginLeft = '0px'
      card.style.width = '100%'
      card.style.maxWidth = '100%'
      return
    }
    // Outer fallback: align strictly to the stable response markdown column container
    // (excluding `model-thoughts` and never scanning individual `<p>/<ul>/<h1-4>` children).
    let refCol: HTMLElement | null = null
    const allResps = Array.from(document.querySelectorAll<HTMLElement>('model-response, [data-message-author-role="model"]'))
    for (let i = allResps.length - 2; i >= 0; i -= 1) {
      const prevResp = allResps[i]
      if (!prevResp) continue
      refCol = findResponseMarkdownCol(prevResp)
      if (refCol) break
    }
    if (!refCol) {
      const lastResp = allResps[allResps.length - 1]
      if (lastResp) {
        const cand = lastResp.querySelector<HTMLElement>('.response-content, message-content')
        if (cand && isVerticalBlock(cand) && cand.getBoundingClientRect().width > 40) {
          refCol = cand
        }
      }
    }
    const parentRect = target.parent.getBoundingClientRect()
    const colRect = refCol?.getBoundingClientRect() ?? null
    if (colRect && colRect.width > 40 && parentRect.width > 40) {
      const leftOffset = Math.max(0, Math.round(colRect.left - parentRect.left))
      const maxAvail = Math.max(40, Math.round(parentRect.width - leftOffset + 2))
      const colWidth = Math.min(Math.round(colRect.width), maxAvail)
      card.style.marginLeft = `${leftOffset}px`
      card.style.width = `${colWidth}px`
      card.style.maxWidth = '100%'
    } else {
      card.style.marginLeft = '0px'
      card.style.width = '100%'
      card.style.maxWidth = '100%'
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
    const active = isGenerating() || document.body.innerText.includes('正在连接 Gemini Local Mcp')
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
    lastRenderSig = ''
  }

  // Keep fallback alignment locked instantaneously during Alt-drawer transitions & window resizes.
  let transitionRaf = 0
  const trackTransitionAlignment = (): void => {
    if (transitionRaf) cancelAnimationFrame(transitionRaf)
    const start = performance.now()
    const step = (): void => {
      syncAlignmentOnly()
      if (performance.now() - start < 220) {
        transitionRaf = requestAnimationFrame(step)
      } else {
        transitionRaf = 0
      }
    }
    transitionRaf = requestAnimationFrame(step)
  }

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(scheduleAlignSync)
    if (document.body) ro.observe(document.body)
    else ro.observe(document.documentElement)
  }
  window.addEventListener('resize', scheduleAlignSync)
  window.addEventListener('lh-drawer-layout', trackTransitionAlignment)
  const domMo = new MutationObserver(() => {
    const card = document.getElementById(CARD_ID)
    if (!card) return
    const target = findMountTarget()
    if (target && (card.parentElement !== target.parent || (target.isTextColumn && card.style.marginLeft !== '0px'))) {
      scheduleAlignSync()
    }
  })
  domMo.observe(document.documentElement, { childList: true, subtree: true })

  // Reset timeline marker on ANY turn start (Enter, send click, lh-ask option, skip, quiz pill).
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) resetTurn()
  }, true)
  window.addEventListener('lh-mcp-reset-turn', resetTurn)

  if (pollTimer === undefined) void poll()
}
