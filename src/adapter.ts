/**
 * Minimal, pure DOM adapter for gemini.google.com.
 */
import { stripInjectedPrefix } from './promptInject.ts'
export {
  upgradeAskCards,
  type AskPayload,
  type AskQuestionItem,
  type NormalizedAskGroup,
  type OptionLayout,
} from './askCard.ts'
const STOP_RE = /stop|cancel|停止|中止|中断|停止回答|停止生成/i
const SEND_RE = /send|submit|发送|提交/i
const ATTACH_RE = /attach|upload|add files|open upload|上传|添加|附件/i
const CHAT_ID_RE = /(?:\/u\/\d+)?\/app\/([a-zA-Z0-9_-]{4,})/
const BLANK_APP_PATH_RE = /^(?:\/u\/\d+)?\/app\/?$/

/** True only on the blank new-chat page (`/app` or `/u/0/app`), never on `/skills`, `/gems`, etc. */
export function isBlankAppPath(pathname: string = location.pathname): boolean {
  return BLANK_APP_PATH_RE.test(pathname)
}

/** Count rendered user/model message bubbles on the page (0 means blank new chat). */
export function countRenderedMessages(): number {
  return document.querySelectorAll('user-query, model-response, [data-message-author-role="user"], [data-message-author-role="model"]').length
}

/** Find the composer toolbar left anchor (next to the native `+`/attach button). */
export function findComposerToolbarAnchor(): { container: HTMLElement; after: Element | null } | null {
  const input = findInput()
  if (!input) return null
  const composerRoot = (input.closest('input-area-v2, .input-area-container, form, [role="region"]') as HTMLElement | null)
    ?? input.parentElement?.parentElement?.parentElement
    ?? input.parentElement
  if (!composerRoot) return null
  const buttons = Array.from(composerRoot.querySelectorAll<HTMLButtonElement>('button[aria-label]'))
  const attachBtn = buttons.find(b => !b.closest('#lh-mode-picker') && ATTACH_RE.test(b.getAttribute('aria-label') ?? ''))
    ?? buttons.find(b => !b.closest('#lh-mode-picker') && b.textContent?.trim() === '+')
  if (attachBtn && attachBtn.parentElement) {
    return { container: attachBtn.parentElement, after: attachBtn }
  }
  return { container: composerRoot, after: null }
}

/** Extract stable Gemini conversation ID from `/app/<id>` or `/u/0/app/<id>`. */
export function extractChatId(urlOrPath: string = location.pathname): string | null {
  try {
    const pathname = /^https?:\/\//i.test(urlOrPath) ? new URL(urlOrPath).pathname : urlOrPath
    const match = CHAT_ID_RE.exec(pathname)
    return match?.[1] ?? null
  } catch {
    return null
  }
}

/**
 * Shared conversation switcher used by both sidebar folders and drawer provenance jumps.
 * Uses native <a>.click() for instant SPA switching when present in the DOM;
 * falls back to real navigation when the chat is not yet mounted so Angular never gets stuck on a stale URL.
 */
export function navigateToGeminiChat(url: string, knownId?: string): void {
  const id = knownId || extractChatId(url)
  if (id) {
    const sidebarLinks = document.querySelectorAll<HTMLAnchorElement>(
      'nav a[href*="/app/"], aside a[href*="/app/"], bard-sidenav a[href*="/app/"], side-navigation-content a[href*="/app/"]',
    )
    for (const a of sidebarLinks) {
      if (a.closest('#lh-folders-root')) continue
      if (extractChatId(a.getAttribute('href') ?? '') === id) { a.click(); return }
    }
    const fallback = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/app/"]'))
      .find(a => !a.closest('#lh-folders-root') && extractChatId(a.getAttribute('href') ?? '') === id)
    if (fallback) { fallback.click(); return }

    const userPrefix = /^(\/u\/\d+)\//.exec(location.pathname)?.[1] ?? ''
    const nextUrl = `${location.origin}${userPrefix}/app/${id}`
    if (location.href !== nextUrl) window.location.href = nextUrl
    return
  }
  if (url && location.href !== url) window.location.href = url
}

export function findInput(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    'div[contenteditable="true"][role="textbox"], div[contenteditable="true"][aria-label], textarea[aria-label]',
  )
}

export function findSendButton(): HTMLButtonElement | null {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('button[aria-label]'))
    .find(b => !b.disabled && SEND_RE.test(b.getAttribute('aria-label') ?? '')) ?? null
}

export function isGenerating(): boolean {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('button[aria-label]'))
    .some(b => STOP_RE.test(b.getAttribute('aria-label') ?? ''))
}

export function readInputText(el: HTMLElement): string {
  return (el instanceof HTMLTextAreaElement ? el.value : el.innerText || el.textContent || '').trim()
}

export function writeInputText(el: HTMLElement, text: string): void {
  el.focus()
  if (el instanceof HTMLTextAreaElement) {
    el.value = text
    el.dispatchEvent(new Event('input', { bubbles: true }))
    return
  }
  const sel = window.getSelection()
  const range = document.createRange()
  range.selectNodeContents(el)
  sel?.removeAllRanges()
  sel?.addRange(range)
  if (!document.execCommand('insertText', false, text)) {
    el.textContent = text
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }))
  }
}

export function submitMessage(text: string): boolean {
  const input = findInput()
  if (!input) return false
  window.dispatchEvent(new CustomEvent('lh-mcp-reset-turn'))
  writeInputText(input, text)
  setTimeout(() => {
    const btn = findSendButton()
    if (btn) btn.click()
    else input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  }, 40)
  return true
}

/** Extract the latest raw `(userInput, assistantReply)` pair once Gemini finishes streaming. */
export function readLatestTurn(): { userInput: string; assistantReply: string } | null {
  const responses = Array.from(document.querySelectorAll<HTMLElement>('model-response, [data-message-author-role="model"], [aria-label*="Gemini"]'))
  const queries = Array.from(document.querySelectorAll<HTMLElement>('user-query, [data-message-author-role="user"]'))
  const lastResp = responses.at(-1)
  if (!lastResp) return null
  const assistantReply = (lastResp.innerText || lastResp.textContent || '').trim()
  if (!assistantReply) return null
  const userInput = stripInjectedPrefix((queries.at(-1)?.innerText ?? queries.at(-1)?.textContent ?? '').trim())
  return { userInput, assistantReply }
}

const QUIZ_BTN_STYLE_ID = 'lh-quiz-btn-style'
const QUIZ_BTN_CSS = `
#lh-quiz-btn-wrap {
  display: inline-flex; align-items: center; flex: none; margin-left: 4px; vertical-align: middle;
}
#lh-quiz-btn-wrap.lh-quiz-fallback {
  display: flex; justify-content: flex-start; margin: 6px 0 2px;
}
#lh-quiz-btn {
  display: inline-flex; align-items: center; justify-content: center;
  height: 28px; padding: 0 10px; border-radius: 999px;
  border: 1px solid rgba(138,180,248,0.34);
  background: rgba(138,180,248,0.10); color: #93c5fd;
  font: 12px/1 "Google Sans", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
  cursor: pointer; white-space: nowrap;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}
#lh-quiz-btn:hover {
  background: rgba(138,180,248,0.22); border-color: rgba(138,180,248,0.60); color: #ffffff;
}
`

function ensureQuizBtnStyle(): void {
  if (document.getElementById(QUIZ_BTN_STYLE_ID)) return
  const style = document.createElement('style')
  style.id = QUIZ_BTN_STYLE_ID
  style.textContent = QUIZ_BTN_CSS
  document.documentElement.appendChild(style)
}

function findActionBarContainer(resp: HTMLElement): { bar: HTMLElement; after: Element | null } | null {
  const btns = Array.from(resp.querySelectorAll<HTMLButtonElement>('button[aria-label]'))
    .filter(b => !b.closest('#lh-quiz-btn-wrap'))
  const moreBtn = btns.find(b => /more|更多|show more|more options/i.test(b.getAttribute('aria-label') ?? ''))
  const anyActionBtn = moreBtn
    ?? btns.find(b => /good response|bad response|like|dislike|thumb|赞|踩|copy|复制|share|分享|redo|重新生成|regenerate/i.test(b.getAttribute('aria-label') ?? ''))
  if (anyActionBtn) {
    // Walk up until we reach the TRUE horizontal row that contains the whole `👍 👎 🔄 ⧉ ⋯` toolbar (>= 3 buttons).
    let node: HTMLElement | null = anyActionBtn.parentElement
    let directChild: Element = anyActionBtn
    for (let depth = 0; depth < 6 && node && node !== resp; depth += 1) {
      const count = node.querySelectorAll('button[aria-label]').length
      const cs = getComputedStyle(node)
      const isRow = cs.display.includes('flex') && cs.flexDirection !== 'column'
      if (count >= 3 && isRow) {
        return { bar: node, after: directChild }
      }
      directChild = node
      node = node.parentElement
    }
  }
  const direct = resp.querySelector<HTMLElement>(
    'message-actions .buttons-container-v2, message-actions .buttons-container, .response-container-footer .buttons-container',
  )
  return direct ? { bar: direct, after: direct.lastElementChild } : null
}

/**
 * Keep a single subtle `考考我` pill right beside Gemini's native action bar (`👍 👎 🔄 ⧉ ⋯`)
 * on the latest completed model response, only inside learning-mode chats.
 */
export function syncQuizButton(enabled: boolean, onQuiz: () => void): void {
  const existingWrap = document.getElementById('lh-quiz-btn-wrap')
  if (!enabled || isGenerating()) {
    existingWrap?.remove()
    return
  }
  const responses = document.querySelectorAll<HTMLElement>('model-response, [data-message-author-role="model"]')
  const lastResp = responses[responses.length - 1]
  if (!lastResp || !(lastResp.innerText || lastResp.textContent || '').trim()) {
    existingWrap?.remove()
    return
  }
  // Avoid duplicating if the latest response is already showing an active ask card.
  if (lastResp.querySelector('.lh-ask-card')) {
    existingWrap?.remove()
    return
  }
  // Only show `考考我` once Gemini's native action bar (`👍 👎 🔄 ⧉ ⋯`) has appeared after streaming ends.
  const found = findActionBarContainer(lastResp)
  if (!found) {
    existingWrap?.remove()
    return
  }
  ensureQuizBtnStyle()
  let wrap = existingWrap
  if (!wrap) {
    wrap = document.createElement('div')
    wrap.id = 'lh-quiz-btn-wrap'
    const btn = document.createElement('button')
    btn.id = 'lh-quiz-btn'
    btn.type = 'button'
    btn.textContent = '考考我'
    btn.title = '围绕刚才学完的内容统一出题检测盲区'
    btn.onclick = (e) => {
      e.preventDefault()
      e.stopPropagation()
      onQuiz()
    }
    wrap.appendChild(btn)
  }
  wrap.classList.remove('lh-quiz-fallback')
  const { bar, after } = found
  if (wrap.parentElement !== bar) {
    if (after && after.parentElement === bar && after.nextSibling) {
      bar.insertBefore(wrap, after.nextSibling)
    } else {
      bar.appendChild(wrap)
    }
  }
}
