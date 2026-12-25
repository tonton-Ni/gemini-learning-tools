/**
 * Minimal, pure DOM adapter for gemini.google.com.
 * ZERO prompt text modification, ZERO bubble text stripping/truncation, ZERO lh-lookup relays.
 */
const STOP_RE = /stop|停止|中止/i
const SEND_RE = /send|submit|发送|提交/i
const ATTACH_RE = /attach|upload|add files|open upload|上传|添加|附件/i
const CHAT_ID_RE = /(?:\/u\/\d+)?\/app\/([a-zA-Z0-9_-]{4,})/

export interface AskPayload { question: string; options: string[] }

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
  const userInput = (queries.at(-1)?.innerText ?? queries.at(-1)?.textContent ?? '').trim()
  return { userInput, assistantReply }
}

/** Upgrade `lh-ask` / `{"question":...,"options":[...]}` JSON code blocks into dark clickable cards. */
export function upgradeAskCards(onPick: (option: string) => void): void {
  const candidates = document.querySelectorAll<HTMLElement>('pre code, code.language-lh-ask, pre')
  for (const el of candidates) {
    const host = el.closest('pre') ?? el
    if (host.dataset.lhAsk === '1' || host.closest('#lh-folders-root')) continue
    const raw = (el.textContent ?? '').trim().replace(/^\s*\{\s*"question"/, '{"question"')
    if (!raw.startsWith('{"question":') && !el.classList.contains('language-lh-ask')) continue
    if (!raw.includes('"options"')) continue
    try {
      const obj = JSON.parse(raw) as Partial<AskPayload>
      if (typeof obj.question !== 'string' || !Array.isArray(obj.options)) continue
      const options = obj.options.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      if (options.length === 0) continue
      host.dataset.lhAsk = '1'
      const card = document.createElement('div')
      card.style.cssText = 'padding:12px 14px;border:1px solid rgba(96,165,250,.35);border-radius:10px;background:#161922;color:#e6e8eb;font:13px/1.5 system-ui,sans-serif;'
      const title = document.createElement('div')
      title.textContent = obj.question
      title.style.cssText = 'margin-bottom:8px;font-weight:500;color:#f8fafc;'
      card.appendChild(title)
      const row = document.createElement('div')
      row.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;'
      for (const opt of options) {
        const btn = document.createElement('button')
        btn.type = 'button'; btn.textContent = opt
        btn.style.cssText = 'padding:5px 10px;border:1px solid rgba(255,255,255,.16);border-radius:7px;background:rgba(255,255,255,.06);color:#e6e8eb;cursor:pointer;font:12px system-ui,sans-serif;'
        btn.onclick = () => { onPick(opt) }
        row.appendChild(btn)
      }
      card.appendChild(row); host.replaceWith(card)
    } catch { continue }
  }
}
