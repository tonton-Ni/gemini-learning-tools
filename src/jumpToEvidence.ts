/**
 * Scroll-to-turn helper for jumping from a node provenance snippet to the exact
 * message bubble in Gemini (works across both SPA navigation and full reload).
 */
import { extractChatId } from './adapter.ts'

export const PENDING_JUMP_KEY = 'lh_pending_jump'
const JUMP_STYLE_ID = 'lh-jump-highlight-style'

export interface PendingJumpTarget {
  chatId: string
  userSnippet?: string
  assistantSnippet?: string
  ts: number
}

function normalizeSnippet(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function flashJumpTarget(el: HTMLElement): void {
  if (!document.getElementById(JUMP_STYLE_ID)) {
    const style = document.createElement('style')
    style.id = JUMP_STYLE_ID
    style.textContent = `
      .lh-jump-flash {
        outline: 2px solid rgba(138,180,248,0.85) !important;
        outline-offset: 4px !important;
        border-radius: 12px !important;
        background-color: rgba(138,180,248,0.10) !important;
        transition: outline-color 0.6s ease, background-color 0.6s ease !important;
      }
    `
    document.documentElement.appendChild(style)
  }
  el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  el.classList.add('lh-jump-flash')
  window.setTimeout(() => { el.classList.remove('lh-jump-flash') }, 2600)
}

export function consumePendingJump(): void {
  let raw: string | null = null
  try { raw = sessionStorage.getItem(PENDING_JUMP_KEY) } catch { return }
  if (!raw) return
  let target: Partial<PendingJumpTarget>
  try { target = JSON.parse(raw) as Partial<PendingJumpTarget> } catch {
    try { sessionStorage.removeItem(PENDING_JUMP_KEY) } catch { /* ignore */ }
    return
  }
  if (!target.chatId || (typeof target.ts === 'number' && Date.now() - target.ts > 20000)) {
    try { sessionStorage.removeItem(PENDING_JUMP_KEY) } catch { /* ignore */ }
    return
  }
  if (extractChatId(location.pathname) !== target.chatId) return

  const userNeedle = normalizeSnippet(target.userSnippet ?? '').replace(/…$/, '').slice(0, 28)
  const assistNeedle = normalizeSnippet(target.assistantSnippet ?? '').replace(/…$/, '').slice(0, 32)
  let matched: HTMLElement | null = null

  if (userNeedle.length >= 2) {
    for (const q of document.querySelectorAll<HTMLElement>('user-query, [data-message-author-role="user"]')) {
      if (normalizeSnippet(q.innerText || q.textContent || '').includes(userNeedle)) {
        matched = q
        break
      }
    }
  }
  if (!matched && assistNeedle.length >= 4) {
    for (const r of document.querySelectorAll<HTMLElement>('model-response, [data-message-author-role="model"]')) {
      if (normalizeSnippet(r.innerText || r.textContent || '').includes(assistNeedle)) {
        matched = r
        break
      }
    }
  }
  if (!matched) return
  try { sessionStorage.removeItem(PENDING_JUMP_KEY) } catch { /* ignore */ }
  flashJumpTarget(matched)
}
