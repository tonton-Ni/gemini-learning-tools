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
  margin: 8px 0 10px; border-radius: 10px;
  color: #cbd5e1;
  font: 12.5px/1.45 "Google Sans", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
  box-sizing: border-box;
}
.lh-mt-head {
  display: inline-flex; align-items: center; gap: 6px; padding: 3px 6px; margin-left: -6px;
  border: 0; border-radius: 7px; background: transparent; color: #9aa0a6;
  font: inherit; font-size: 12.5px; cursor: pointer;
}
.lh-mt-head:hover { background: rgba(255,255,255,0.05); color: #e3e3e3; }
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
  padding-left: 4px;
}
.lh-mt-row {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  width: 100%; box-sizing: border-box; padding: 4px 8px; border-radius: 7px;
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

function findMountTarget(): { parent: HTMLElement; before: Node | null } | null {
  const responses = document.querySelectorAll<HTMLElement>('model-response, [data-message-author-role="model"]')
  const lastResp = responses[responses.length - 1]
  if (!lastResp) return null
  return { parent: lastResp, before: lastResp.firstChild }
}

let initialized = false

export function initMcpActivityTimeline(): void {
  if (initialized) return
  initialized = true
  ensureStyle()

  let collapsed = false
  let expandedItemId: number | null = null
  let sessionStartMs = 0
  let lastItems: McpActivityItem[] = []
  let pollTimer: number | undefined

  const render = (): void => {
    const visible = lastItems.filter(it => it.startedAt >= sessionStartMs - 1500)
    const existing = document.getElementById(CARD_ID)
    if (visible.length === 0) {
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
    if (card.parentElement !== target.parent) {
      target.parent.insertBefore(card, target.before)
    }

    const running = visible.some(i => i.status === 'running')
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
    head.onclick = () => { collapsed = !collapsed; render() }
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

  // Reset timeline marker when the user sends a new message.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      sessionStartMs = Date.now()
      expandedItemId = null
    }
  }, true)

  if (pollTimer === undefined) void poll()
}
