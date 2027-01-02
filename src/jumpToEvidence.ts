/**
 * Precise scroll-to-turn helper for jumping from a node provenance snippet to
 * the exact conversation turn in Gemini (works across SPA route changes,
 * full reloads, lazy-loaded upper history, and MCP-summarized snippets).
 */
import { extractChatId } from './adapter.ts'
import { stripInjectedPrefix } from './promptInject.ts'

export const PENDING_JUMP_KEY = 'lh_pending_jump'
const JUMP_STYLE_ID = 'lh-jump-highlight-style'
const JUMP_TTL_MS = 35000
const SPA_SETTLE_MS = 350
const MAX_HISTORY_SCROLL_ATTEMPTS = 4
const HISTORY_SCROLL_GAP_MS = 700

export interface PendingJumpTarget {
  chatId: string
  fromChatId?: string | null
  userSnippet?: string
  assistantSnippet?: string
  ts: number
}

interface TurnPair {
  userEl: HTMLElement | null
  modelEl: HTMLElement | null
  userText: string
  modelText: string
  userCompact: string
  modelCompact: string
  combinedCompact: string
}

const SUB_SUP_MAP: Record<string, string> = {
  '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4',
  '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9',
  '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4',
  '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9',
}

let trackedJumpKey = ''
let arrivedAtMs = 0
let scrollAttempts = 0
let lastScrollAttemptMs = 0

function resetJumpTracking(key: string): void {
  if (trackedJumpKey === key) return
  trackedJumpKey = key
  arrivedAtMs = 0
  scrollAttempts = 0
  lastScrollAttemptMs = 0
}

function clearPendingJump(): void {
  trackedJumpKey = ''
  arrivedAtMs = 0
  scrollAttempts = 0
  lastScrollAttemptMs = 0
  try { sessionStorage.removeItem(PENDING_JUMP_KEY) } catch { /* ignore */ }
}

function cleanText(raw: string): string {
  let s = stripInjectedPrefix(raw.replace(/^\s*(?:你说|You said)\s*/i, ''))
    .replace(/[₀-₉⁰-⁹]/g, ch => SUB_SUP_MAP[ch] ?? ch)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:你说|You said)\s*/i, '')
    .replace(/…$/, '')
    .trim()
  // Deduplicate accidental exact double-capture (e.g. "ABC ABC" from dual DOM nodes).
  if (s.length >= 6) {
    const mid = Math.floor(s.length / 2)
    if (s[mid] === ' ' && s.slice(0, mid) === s.slice(mid + 1)) {
      s = s.slice(0, mid)
    }
  }
  return s.toLowerCase()
}

function compactForFuzzy(text: string): string {
  return cleanText(text).replace(/[^\p{L}\p{N}]+/gu, '')
}

function toBigrams(compact: string): Set<string> {
  const out = new Set<string>()
  if (compact.length < 2) {
    if (compact.length === 1) out.add(compact)
    return out
  }
  for (let i = 0; i < compact.length - 1; i += 1) {
    out.add(compact.slice(i, i + 2))
  }
  return out
}

function bigramContainment(needleCompact: string, hayCompact: string): number {
  if (needleCompact.length < 2 || hayCompact.length < 2) return 0
  const needle = toBigrams(needleCompact)
  if (needle.size === 0) return 0
  let hits = 0
  for (const bg of needle) {
    if (hayCompact.includes(bg)) hits += 1
  }
  return hits / needle.size
}

function readElText(el: HTMLElement | null): string {
  if (!el) return ''
  return cleanText(el.innerText || el.textContent || '')
}

function collectTurnPairs(): TurnPair[] {
  const userSel = 'user-query, [data-message-author-role="user"]'
  const modelSel = 'model-response, [data-message-author-role="model"]'
  const turnContainers = Array.from(document.querySelectorAll<HTMLElement>('.conversation-container, conversation-turn'))

  const makePair = (userEl: HTMLElement | null, modelEl: HTMLElement | null): TurnPair => {
    const userText = readElText(userEl)
    const modelText = readElText(modelEl)
    const userCompact = compactForFuzzy(userText)
    const modelCompact = compactForFuzzy(modelText)
    return {
      userEl,
      modelEl,
      userText,
      modelText,
      userCompact,
      modelCompact,
      combinedCompact: userCompact + modelCompact,
    }
  }

  if (turnContainers.length > 0) {
    const pairs: TurnPair[] = []
    for (const box of turnContainers) {
      const u = box.querySelector<HTMLElement>(userSel)
      const m = box.querySelector<HTMLElement>(modelSel)
      if (u || m) pairs.push(makePair(u, m))
    }
    if (pairs.length > 0) return pairs
  }

  const users = Array.from(document.querySelectorAll<HTMLElement>(userSel))
  const models = Array.from(document.querySelectorAll<HTMLElement>(modelSel))
  const len = Math.max(users.length, models.length)
  const pairs: TurnPair[] = []
  for (let i = 0; i < len; i += 1) {
    pairs.push(makePair(users[i] ?? null, models[i] ?? null))
  }
  return pairs
}

function findMatchingTurn(target: PendingJumpTarget, pairs: TurnPair[]): HTMLElement | null {
  const userClean = cleanText(target.userSnippet ?? '')
  const assistClean = cleanText(target.assistantSnippet ?? '')
  const userNeedle = userClean.slice(0, Math.min(24, userClean.length))
  const assistNeedle = assistClean.slice(0, Math.min(28, assistClean.length))
  const userNeedleCompact = compactForFuzzy(userClean).slice(0, 32)
  const assistNeedleCompact = compactForFuzzy(assistClean).slice(0, 36)
  const combinedNeedleCompact = (userNeedleCompact + assistNeedleCompact).slice(0, 64)

  // Tier 1: fast exact normalized substring or compact punctuation-stripped substring.
  if (userNeedle.length >= 2 || userNeedleCompact.length >= 4) {
    for (const p of pairs) {
      if (!p.userEl && !p.modelEl) continue
      const hitUser = (userNeedle.length >= 2 && p.userText.includes(userNeedle))
        || (userNeedleCompact.length >= 4 && p.userCompact.includes(userNeedleCompact))
      if (hitUser) return p.userEl ?? p.modelEl
    }
  }
  if (assistNeedle.length >= 4 || assistNeedleCompact.length >= 6) {
    for (const p of pairs) {
      if (!p.userEl && !p.modelEl) continue
      const hitModel = (assistNeedle.length >= 4 && p.modelText.includes(assistNeedle))
        || (assistNeedleCompact.length >= 6 && p.modelCompact.includes(assistNeedleCompact))
      if (hitModel) return p.userEl ?? p.modelEl
    }
  }

  // Tier 2: robust character-bigram overlap (handles MCP summaries, KaTeX formatting, punctuation diffs).
  let bestEl: HTMLElement | null = null
  let bestScore = 0
  for (const p of pairs) {
    const uScore = userNeedleCompact.length >= 4 ? bigramContainment(userNeedleCompact, p.userCompact) : 0
    const mScore = assistNeedleCompact.length >= 6 ? bigramContainment(assistNeedleCompact, p.modelCompact) * 0.85 : 0
    const cScore = combinedNeedleCompact.length >= 6 ? bigramContainment(combinedNeedleCompact, p.combinedCompact) * 0.9 : 0
    const score = Math.max(uScore, mScore, cScore)
    if (score > bestScore) {
      bestScore = score
      bestEl = p.userEl ?? p.modelEl
    }
  }
  return bestScore >= 0.34 ? bestEl : null
}

function findScrollableAncestor(el: HTMLElement | null): HTMLElement | null {
  let cur = el?.parentElement ?? null
  while (cur && cur !== document.body) {
    if (cur.scrollHeight > cur.clientHeight + 20) {
      const oy = getComputedStyle(cur).overflowY
      if (oy === 'auto' || oy === 'scroll' || oy === 'overlay') return cur
    }
    cur = cur.parentElement
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement
}

function flashJumpTarget(el: HTMLElement): void {
  if (!document.getElementById(JUMP_STYLE_ID)) {
    const style = document.createElement('style')
    style.id = JUMP_STYLE_ID
    style.textContent = `
      .lh-jump-flash {
        outline: 2px solid rgba(138,180,248,0.88) !important;
        outline-offset: 4px !important;
        border-radius: 12px !important;
        background-color: rgba(138,180,248,0.12) !important;
        transition: outline-color 0.6s ease, background-color 0.6s ease !important;
      }
    `
    document.documentElement.appendChild(style)
  }

  let cancelled = false
  const timers: number[] = []
  const cancelStabilizers = (): void => {
    if (cancelled) return
    cancelled = true
    for (const id of timers) clearTimeout(id)
    window.removeEventListener('wheel', cancelStabilizers, true)
    window.removeEventListener('pointerdown', cancelStabilizers, true)
    window.removeEventListener('touchstart', cancelStabilizers, true)
  }
  window.addEventListener('wheel', cancelStabilizers, { capture: true, passive: true })
  window.addEventListener('pointerdown', cancelStabilizers, { capture: true, passive: true })
  window.addEventListener('touchstart', cancelStabilizers, { capture: true, passive: true })

  el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  el.classList.add('lh-jump-flash')

  // Guard against Gemini's post-load auto-scroll-to-bottom yanking the viewport away.
  for (const delay of [320, 850]) {
    timers.push(window.setTimeout(() => {
      if (cancelled || !el.isConnected) return
      el.scrollIntoView({ behavior: 'auto', block: 'center' })
    }, delay))
  }
  timers.push(window.setTimeout(() => {
    cancelStabilizers()
  }, 1100))
  window.setTimeout(() => { el.classList.remove('lh-jump-flash') }, 3000)
}

export function consumePendingJump(): void {
  let raw: string | null = null
  try { raw = sessionStorage.getItem(PENDING_JUMP_KEY) } catch { return }
  if (!raw) return
  let target: Partial<PendingJumpTarget>
  try { target = JSON.parse(raw) as Partial<PendingJumpTarget> } catch {
    clearPendingJump()
    return
  }
  if (!target.chatId || (typeof target.ts === 'number' && Date.now() - target.ts > JUMP_TTL_MS)) {
    clearPendingJump()
    return
  }
  const curChatId = extractChatId(location.pathname)
  if (curChatId !== target.chatId) return

  const key = `${target.chatId}:${target.ts ?? 0}`
  resetJumpTracking(key)
  const now = Date.now()

  // Cross-chat SPA guard: wait briefly after route change so Angular swaps out stale bubbles.
  if (target.fromChatId && target.fromChatId !== target.chatId) {
    if (arrivedAtMs === 0) arrivedAtMs = now
    if (now - arrivedAtMs < SPA_SETTLE_MS) return
  }

  const pairs = collectTurnPairs()
  if (pairs.length === 0) return

  const matched = findMatchingTurn(target as PendingJumpTarget, pairs)
  if (matched) {
    clearPendingJump()
    flashJumpTarget(matched)
    return
  }

  // Lazy-loaded upper history: scroll to top up to 4 times to force older turns to mount.
  if (scrollAttempts < MAX_HISTORY_SCROLL_ATTEMPTS && now - lastScrollAttemptMs >= HISTORY_SCROLL_GAP_MS) {
    const firstEl = pairs[0]?.userEl ?? pairs[0]?.modelEl ?? null
    const scroller = findScrollableAncestor(firstEl)
    if (scroller && scroller.scrollTop > 0) {
      scroller.scrollTop = 0
      scrollAttempts += 1
      lastScrollAttemptMs = now
    } else if (scroller && scroller.scrollTop === 0) {
      scrollAttempts += 1
      lastScrollAttemptMs = now
      scroller.dispatchEvent(new Event('scroll', { bubbles: true }))
    }
  }
}
