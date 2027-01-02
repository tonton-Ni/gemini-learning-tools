/**
 * Minimal first-turn context hint for learning-graph chats on gemini.google.com.
 * Prepends a single concise line reminding Gemini that Gemini Local Mcp is mounted
 * and which Skills to follow, followed by `\n` and the user's real first input.
 * Hides the injected prefix line cleanly in the rendered user message DOM and strips
 * it from provenance capture (`readLatestTurn` / `jumpToEvidence`).
 */
import type { LearnMode } from './types.ts'

const HIDE_STYLE_ID = 'lh-hidden-inject-style'
const HIDE_CLASS = 'lh-hidden-inject-line'

export const INJECTED_LINE_ONLY_RE = /^\u200B?（已挂载 Gemini Local Mcp，当前为 (?:Deep|Sys) 模式：[^）\n]*）$/
export const INJECTED_PREFIX_RE = /^\u200B?（已挂载 Gemini Local Mcp，当前为 (?:Deep|Sys) 模式：[^）\n]*）(?:[ \t]*\r?\n)+/

export function buildFirstTurnPrefix(mode: LearnMode): string {
  const modeLabel = mode === 'sys' ? 'Sys' : 'Deep'
  return `（已挂载 Gemini Local Mcp，当前为 ${modeLabel} 模式：请先调用 learn_get_active，并按 learn-tutor / learn-graph 等学习 skill 回复下方问题，标题请按下方问题命名）`
}

export function hasInjectedPrefix(text: string): boolean {
  return INJECTED_PREFIX_RE.test(text.trimStart()) || INJECTED_LINE_ONLY_RE.test(text.trim())
}

export function prependFirstTurnPrefix(raw: string, mode: LearnMode): string {
  if (hasInjectedPrefix(raw)) return raw
  return `${buildFirstTurnPrefix(mode)}\n${raw}`
}

export function stripInjectedPrefix(text: string): string {
  const trimmedStart = text.trimStart()
  if (INJECTED_PREFIX_RE.test(trimmedStart)) {
    return trimmedStart.replace(INJECTED_PREFIX_RE, '')
  }
  if (INJECTED_LINE_ONLY_RE.test(trimmedStart.trim())) {
    return ''
  }
  return text
}

function ensureHideStyle(): void {
  if (document.getElementById(HIDE_STYLE_ID)) return
  const style = document.createElement('style')
  style.id = HIDE_STYLE_ID
  style.textContent = `.${HIDE_CLASS} { display: none !important; }`
  document.documentElement.appendChild(style)
}

function hideElement(el: HTMLElement): void {
  if (!el.classList.contains(HIDE_CLASS)) el.classList.add(HIDE_CLASS)
  if (el.dataset.lhHiddenInject !== '1') el.dataset.lhHiddenInject = '1'
}

export function hideInjectedPrefixesInDom(): void {
  ensureHideStyle()
  const queries = document.querySelectorAll<HTMLElement>('user-query, [data-message-author-role="user"]')
  for (const queryEl of queries) {
    if (queryEl.closest('textarea, input, [contenteditable="true"]')) continue

    // Case A: injected prefix rendered as its own line element (<p>, .query-text-line, or leaf <div>).
    const lines = queryEl.querySelectorAll<HTMLElement>('p, .query-text-line, div')
    for (const el of lines) {
      if (el.classList.contains(HIDE_CLASS)) continue
      if (el.closest('textarea, input, [contenteditable="true"]')) continue
      if (el.querySelector('p, div')) continue
      if (!INJECTED_LINE_ONLY_RE.test((el.textContent ?? '').trim())) continue
      hideElement(el)
      if (el.nextSibling instanceof HTMLBRElement) hideElement(el.nextSibling)
    }

    // Case B: injected prefix + newline + user text share a single text node.
    const matches: Array<{ node: Text; cutAt: number }> = []
    const walker = document.createTreeWalker(queryEl, NodeFilter.SHOW_TEXT)
    let cur = walker.nextNode()
    while (cur) {
      const textNode = cur as Text
      const parent = textNode.parentElement
      if (parent && !parent.closest(`.${HIDE_CLASS}, textarea, input, [contenteditable="true"]`)) {
        const val = textNode.nodeValue ?? ''
        const leadLen = val.length - val.trimStart().length
        const m = INJECTED_PREFIX_RE.exec(val.slice(leadLen))
        if (m) matches.push({ node: textNode, cutAt: leadLen + m[0].length })
      }
      cur = walker.nextNode()
    }
    for (const { node, cutAt } of matches) {
      const parent = node.parentNode
      if (!parent || !node.nodeValue || cutAt > node.nodeValue.length) continue
      node.splitText(cutAt)
      const wrapper = document.createElement('span')
      wrapper.className = HIDE_CLASS
      wrapper.dataset.lhHiddenInject = '1'
      parent.insertBefore(wrapper, node)
      wrapper.appendChild(node)
      if (wrapper.nextSibling instanceof HTMLBRElement) hideElement(wrapper.nextSibling)
    }
  }
}
