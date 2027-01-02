/**
 * Single- and multi-question interactive quiz card parser, pixel-width responsive option layout
 * engine, per-card pre-select/submit UI, and per-response submission coordinator.
 */

export type OptionLayout = '1x4' | '1x3' | '2+2' | '2+1' | '1x2' | '3+2' | '3col' | '1col'

export interface AskQuestionItem {
  instruction?: string
  question: string
  options: string[]
}

export interface AskPayload {
  instruction?: string
  question?: string
  options?: string[]
  questions?: AskQuestionItem[]
}

export interface NormalizedAskGroup {
  sharedInstruction?: string
  questions: AskQuestionItem[]
}

export interface CardSubmissionEntry {
  sharedInstruction?: string
  questionCount: number
  status: 'submitted' | 'skipped'
  selections: Array<{ letter: string; text: string } | null>
}

interface CardController {
  card: HTMLElement
  sharedInstruction?: string
  questionCount: number
  getSelections: () => Array<{ letter: string; text: string } | null>
  getStatus: () => 'pending' | 'submitted' | 'skipped'
  syncUi: (doneCount: number, totalCount: number, sent: boolean) => void
}

interface ResponseQuizCoordinator {
  cards: CardController[]
  sent: boolean
}

const ASK_STYLE_ID = 'lh-ask-card-style'
const CJK_FULLWIDTH_RE = /[\u2e80-\u9fff\uf900-\ufaff\ufe30-\ufe6f\uff00-\uffef]/
const WIDE_ASCII_RE = /[WM@#%]/
const NARROW_ASCII_RE = /[ilIjtfr1 .,:;'"]/
const OPTION_PREFIX_RE = /^[A-Ha-h]\s*[.:：、)]\s*/
const BLANK_RE = /_{3,}/g
const OPTION_FONT = '13px "Google Sans", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif'
const DEFAULT_CONTAINER_WIDTH_PX = 740
const OPTION_GRID_GAP_PX = 6
const OPTION_CHROME_PX = 50
const FALLBACK_UNIT_PX = 6.8

const ALLOWED_TOP_KEYS = new Set([
  'instruction',
  'desc',
  'description',
  'prompt',
  'title',
  'questions',
  'question',
  'options',
])

const ALLOWED_ITEM_KEYS = new Set([
  'instruction',
  'desc',
  'description',
  'prompt',
  'question',
  'options',
])

const LAYOUT_CLASS_MAP: Record<OptionLayout, string> = {
  '1x4': 'lh-layout-1x4',
  '1x3': 'lh-layout-1x3',
  '2+2': 'lh-layout-2x2',
  '2+1': 'lh-layout-2p1',
  '1x2': 'lh-layout-1x2',
  '3+2': 'lh-layout-3p2',
  '3col': 'lh-layout-3col',
  '1col': 'lh-layout-1col',
}

const responseCoordinators = new WeakMap<Element, ResponseQuizCoordinator>()
let measureCtx: CanvasRenderingContext2D | null | undefined

const ASK_CARD_CSS = `
.lh-ask-card {
  display: block; width: 100%; margin: 6px 0; padding: 10px 14px; border-radius: 12px;
  background: #17191d; border: 1px solid rgba(255,255,255,0.10);
  box-shadow: 0 2px 8px rgba(0,0,0,0.20);
  color: #e3e3e3;
  font: 13.5px/1.42 "Google Sans", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
  box-sizing: border-box;
  container-type: inline-size;
}
.lh-ask-header {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  margin-bottom: 7px; padding-bottom: 6px;
  border-bottom: 1px solid rgba(255,255,255,0.08);
}
.lh-ask-inst {
  flex: 1 1 auto; min-width: 0;
  font-size: 12.5px; line-height: 1.4; color: #a8b3c2; font-weight: 500;
}
.lh-ask-progress {
  flex: none; padding: 1px 8px; border-radius: 999px;
  background: rgba(138,180,248,0.10); border: 1px solid rgba(138,180,248,0.28);
  color: #93c5fd; font-size: 11px; font-weight: 600; line-height: 1.45; white-space: nowrap;
}
.lh-ask-items {
  display: flex; flex-direction: column; gap: 0;
}
.lh-ask-item + .lh-ask-item {
  margin-top: 7px; padding-top: 7px; border-top: 1px solid rgba(255,255,255,0.065);
}
.lh-ask-sub-inst {
  margin: 0 0 3px; font-size: 11.5px; line-height: 1.35; color: #9aa0a6;
}
.lh-ask-q-row {
  display: flex; align-items: flex-start; gap: 7px; margin: 0 0 6px;
}
.lh-ask-num {
  flex: none; min-width: 19px; height: 19px; padding: 0 5px; margin-top: 1px; border-radius: 5px;
  display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box;
  font-size: 11px; font-weight: 600; color: #9aa0a6;
  background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.08);
  transition: background 140ms ease, color 140ms ease, border-color 140ms ease;
}
.lh-ask-num.lh-answered {
  background: rgba(138,180,248,0.20); border-color: rgba(138,180,248,0.58); color: #bfdbfe;
}
.lh-ask-q {
  flex: 1 1 auto; min-width: 0; margin: 0;
  font-size: 13.5px; font-weight: 500; line-height: 1.42; color: #f1f3f4;
  white-space: normal; word-break: break-word;
}
.lh-ask-blank {
  display: inline-block; min-width: 40px; padding: 0 4px; margin: 0 2px;
  border-bottom: 1.5px solid rgba(138,180,248,0.68);
  color: rgba(138,180,248,0.75); text-align: center; line-height: 1.2;
  letter-spacing: 0.08em;
}
.lh-ask-opts {
  display: grid; gap: 6px;
}
.lh-layout-1x4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.lh-layout-1x3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.lh-layout-2x2,
.lh-layout-1x2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.lh-layout-2p1 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.lh-layout-2p1 > .lh-ask-opt:last-child { grid-column: 1 / -1; }
.lh-layout-3col { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.lh-layout-3p2 { grid-template-columns: repeat(6, minmax(0, 1fr)); }
.lh-layout-3p2 > .lh-ask-opt { grid-column: span 2; }
.lh-layout-3p2 > .lh-ask-opt:nth-child(4),
.lh-layout-3p2 > .lh-ask-opt:nth-child(5) { grid-column: span 3; }
.lh-layout-1col { grid-template-columns: minmax(0, 1fr); }
.lh-ask-opt {
  display: flex; align-items: flex-start; gap: 8px; width: 100%; min-width: 0; box-sizing: border-box;
  padding: 6px 10px; border-radius: 8px; text-align: left;
  border: 1px solid rgba(255,255,255,0.09);
  background: rgba(255,255,255,0.035); color: #e3e3e3;
  font: inherit; font-size: 13px; line-height: 1.35; cursor: pointer;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}
.lh-layout-1x4 > .lh-ask-opt,
.lh-layout-1x3 > .lh-ask-opt,
.lh-layout-3col > .lh-ask-opt,
.lh-layout-3p2 > .lh-ask-opt {
  align-items: center; padding: 6px 9px; gap: 6px;
}
.lh-ask-opt:hover:not(:disabled) {
  background: rgba(138,180,248,0.12); border-color: rgba(138,180,248,0.45); color: #ffffff;
}
.lh-ask-opt:disabled { cursor: default; opacity: 0.62; }
.lh-ask-opt.lh-selected {
  opacity: 1 !important;
  background: rgba(138,180,248,0.18); border-color: rgba(138,180,248,0.68); color: #ffffff;
}
.lh-ask-key {
  flex: none; width: 18px; height: 18px; margin-top: 0; border-radius: 5px;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 10.5px; font-weight: 600; color: #9aa0a6; background: rgba(255,255,255,0.07);
  transition: background 140ms ease, color 140ms ease;
}
.lh-ask-opt:hover:not(:disabled) .lh-ask-key,
.lh-ask-opt.lh-selected .lh-ask-key {
  background: #8ab4f8; color: #0f172a;
}
.lh-ask-text { flex: 1 1 auto; min-width: 0; white-space: normal; word-break: break-word; }
.lh-ask-footer {
  display: flex; align-items: center; justify-content: flex-end; gap: 8px;
  margin-top: 8px; padding-top: 6px; border-top: 1px solid rgba(255,255,255,0.06);
}
.lh-ask-footer.lh-single {
  margin-top: 7px; padding-top: 0; border-top: 0;
}
.lh-ask-skip {
  padding: 4px 10px; border-radius: 999px;
  border: 1px solid rgba(255,255,255,0.12);
  background: transparent; color: #9aa0a6;
  font: inherit; font-size: 11.5px; cursor: pointer;
  transition: background 140ms ease, color 140ms ease, border-color 140ms ease;
}
.lh-ask-skip:hover:not(:disabled) {
  background: rgba(255,255,255,0.07); color: #e3e3e3; border-color: rgba(255,255,255,0.24);
}
.lh-ask-skip:disabled { cursor: default; opacity: 0.5; }
.lh-ask-skip.lh-selected {
  opacity: 1 !important; color: #d3e3fd; border-color: rgba(138,180,248,0.45);
  background: rgba(138,180,248,0.12);
}
.lh-ask-undo {
  padding: 4px 8px; border-radius: 999px;
  border: 1px solid rgba(255,255,255,0.12);
  background: transparent; color: #93c5fd;
  font: inherit; font-size: 11.5px; cursor: pointer;
  transition: background 140ms ease, color 140ms ease, border-color 140ms ease;
}
.lh-ask-undo:hover {
  background: rgba(138,180,248,0.12); border-color: rgba(138,180,248,0.42); color: #dbeafe;
}
.lh-ask-submit {
  padding: 4px 12px; border-radius: 999px;
  border: 1px solid rgba(138,180,248,0.34);
  background: rgba(138,180,248,0.14); color: #bfdbfe;
  font: inherit; font-size: 12px; font-weight: 600; cursor: pointer;
  transition: background 140ms ease, color 140ms ease, border-color 140ms ease, opacity 140ms ease;
}
.lh-ask-submit:hover:not(:disabled) {
  background: rgba(138,180,248,0.24); border-color: rgba(138,180,248,0.62); color: #ffffff;
}
.lh-ask-submit.lh-ready {
  background: #8ab4f8; border-color: #8ab4f8; color: #0f172a;
}
.lh-ask-submit.lh-ready:hover:not(:disabled) {
  background: #aecbfa; border-color: #aecbfa; color: #0f172a;
}
.lh-ask-submit:disabled {
  cursor: default; opacity: 0.48;
}
.lh-ask-submit.lh-waiting {
  opacity: 1 !important;
  background: rgba(138,180,248,0.16); border-color: rgba(138,180,248,0.48); color: #bfdbfe;
}
.lh-ask-submit.lh-submitted {
  opacity: 1 !important;
  background: rgba(52,211,153,0.16); border-color: rgba(52,211,153,0.52); color: #a7f3d0;
}
@container (max-width: 520px) {
  .lh-layout-1x4 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@container (max-width: 440px) {
  .lh-layout-1x3,
  .lh-layout-3col,
  .lh-layout-3p2 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .lh-layout-1x3 > .lh-ask-opt,
  .lh-layout-3col > .lh-ask-opt,
  .lh-layout-3p2 > .lh-ask-opt {
    grid-column: auto;
  }
  .lh-layout-1x3 > .lh-ask-opt:last-child:nth-child(odd),
  .lh-layout-3col > .lh-ask-opt:last-child:nth-child(odd),
  .lh-layout-3p2 > .lh-ask-opt:last-child:nth-child(odd) {
    grid-column: 1 / -1;
  }
}
@container (max-width: 320px) {
  .lh-ask-opts { grid-template-columns: minmax(0, 1fr) !important; }
  .lh-ask-opts > .lh-ask-opt { grid-column: auto !important; }
}
`

/** Strip accidental leading option labels like `A:`, `B.`, `C、`, `D)` while preserving `A dog` / `An apple`. */
export function stripOptionPrefix(opt: string): string {
  return opt.trim().replace(OPTION_PREFIX_RE, '')
}

/** Measure proportional visual width units of an option (CJK = 2.0, wide = 1.3, narrow = 0.65, ASCII = 1.0). */
export function optionVisualLength(text: string): number {
  const cleaned = stripOptionPrefix(text)
  let width = 0
  for (const ch of cleaned) {
    if (CJK_FULLWIDTH_RE.test(ch)) width += 2.0
    else if (WIDE_ASCII_RE.test(ch)) width += 1.3
    else if (NARROW_ASCII_RE.test(ch)) width += 0.65
    else width += 1.0
  }
  return Math.round(width * 100) / 100
}

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (measureCtx !== undefined) return measureCtx
  if (typeof document === 'undefined') {
    measureCtx = null
    return null
  }
  try {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (ctx) ctx.font = OPTION_FONT
    measureCtx = ctx
  } catch {
    measureCtx = null
  }
  return measureCtx
}

function measureOptionTextPx(text: string): number {
  const cleaned = stripOptionPrefix(text)
  const ctx = getMeasureContext()
  if (ctx) return ctx.measureText(cleaned).width
  return optionVisualLength(cleaned) * FALLBACK_UNIT_PX
}

/** Choose responsive grid layout from measured option pixel width against actual container inner width. */
export function computeOptionLayout(options: string[], containerWidthPx = DEFAULT_CONTAINER_WIDTH_PX): OptionLayout {
  const n = options.length
  const W = Number.isFinite(containerWidthPx) && containerWidthPx >= 280
    ? containerWidthPx
    : DEFAULT_CONTAINER_WIDTH_PX
  const maxTextPx = Math.max(0, ...options.map(measureOptionTextPx))
  const fitsCols = (cols: number): boolean => (
    maxTextPx <= (W - (cols - 1) * OPTION_GRID_GAP_PX) / cols - OPTION_CHROME_PX
  )

  if (n <= 1) return '1col'
  if (n === 2) return fitsCols(2) ? '1x2' : '1col'
  if (n === 3) return fitsCols(3) ? '1x3' : fitsCols(2) ? '2+1' : '1col'
  if (n === 4) return fitsCols(4) ? '1x4' : fitsCols(2) ? '2+2' : '1col'
  if (n === 5) return fitsCols(3) ? '3+2' : fitsCols(2) ? '2+1' : '1col'
  return fitsCols(3) ? '3col' : fitsCols(2) ? (n % 2 === 1 ? '2+1' : '2+2') : '1col'
}

function firstNonEmptyString(...values: unknown[]): string | undefined {
  for (const v of values) {
    if (typeof v === 'string') {
      const trimmed = v.trim()
      if (trimmed.length > 0) return trimmed
    }
  }
  return undefined
}

function normalizeOptions(rawOptions: unknown): string[] | null {
  if (!Array.isArray(rawOptions)) return null
  const out: string[] = []
  for (const entry of rawOptions) {
    if (typeof entry !== 'string') continue
    const trimmed = entry.trim()
    if (!trimmed) continue
    out.push(stripOptionPrefix(trimmed) || trimmed)
  }
  return out.length > 0 ? out : null
}

function hasOnlyAllowedKeys(obj: Record<string, unknown>, allowed: Set<string>): boolean {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return false
  }
  return true
}

/** Parse single-question JSON, batch `{instruction, questions}` JSON, or top-level JSON array `[...]`. */
export function parseAskPayload(rawText: string, explicitLang = false): NormalizedAskGroup | null {
  const raw = rawText.trim()
  const isObjText = raw.startsWith('{') && raw.endsWith('}')
  const isArrText = raw.startsWith('[') && raw.endsWith(']')
  if (!isObjText && !isArrText) return null
  if (!explicitLang && !raw.includes('"options"')) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }

  if (Array.isArray(parsed)) {
    const questions: AskQuestionItem[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const qObj = item as Record<string, unknown>
      if (!explicitLang && !hasOnlyAllowedKeys(qObj, ALLOWED_ITEM_KEYS)) return null
      const question = firstNonEmptyString(qObj.question)
      const options = normalizeOptions(qObj.options)
      if (!question || !options) continue
      const localInst = firstNonEmptyString(qObj.instruction, qObj.desc, qObj.description, qObj.prompt)
      const normalizedItem: AskQuestionItem = { question, options }
      if (localInst) normalizedItem.instruction = localInst
      questions.push(normalizedItem)
    }
    if (questions.length === 0) return null
    let sharedInstruction: string | undefined
    const firstInst = questions[0].instruction
    if (firstInst && questions.every(q => q.instruction === firstInst)) {
      sharedInstruction = firstInst
      for (const q of questions) delete q.instruction
    }
    return { ...(sharedInstruction ? { sharedInstruction } : {}), questions }
  }

  if (!parsed || typeof parsed !== 'object') return null
  const obj = parsed as Record<string, unknown>
  if (!explicitLang && !hasOnlyAllowedKeys(obj, ALLOWED_TOP_KEYS)) return null

  let sharedInstruction = firstNonEmptyString(
    obj.instruction,
    obj.prompt,
    obj.desc,
    obj.description,
    obj.title,
  )

  if (Array.isArray(obj.questions)) {
    const questions: AskQuestionItem[] = []
    for (const item of obj.questions) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const qObj = item as Record<string, unknown>
      const question = firstNonEmptyString(qObj.question)
      const options = normalizeOptions(qObj.options)
      if (!question || !options) continue
      const localInst = firstNonEmptyString(qObj.instruction)
      const normalizedItem: AskQuestionItem = { question, options }
      if (localInst && localInst !== sharedInstruction) {
        normalizedItem.instruction = localInst
      }
      questions.push(normalizedItem)
    }
    if (questions.length === 0) return null
    if (questions.length === 1 && !sharedInstruction && questions[0].instruction) {
      sharedInstruction = questions[0].instruction
      delete questions[0].instruction
    }
    return { ...(sharedInstruction ? { sharedInstruction } : {}), questions }
  }

  const question = firstNonEmptyString(obj.question)
  const options = normalizeOptions(obj.options)
  if (!question || !options) return null
  return {
    ...(sharedInstruction ? { sharedInstruction } : {}),
    questions: [{ question, options }],
  }
}

/** Format a single card's batch selections into a concise numbered message. */
export function formatBatchAnswers(selections: Array<{ letter: string; text: string } | null>): string {
  const lines = selections.map((sel, idx) => (sel ? `${idx + 1}. ${sel.letter}. ${sel.text}` : `${idx + 1}. （跳过）`))
  return ['我的作答：', ...lines].join('\n')
}

/** Format all submitted/skipped cards within one Gemini response into a single outgoing message. */
export function formatResponseAnswers(entries: CardSubmissionEntry[]): string {
  if (entries.length === 0) return ''
  if (entries.length === 1) {
    const entry = entries[0]
    if (entry.status === 'skipped') {
      return entry.questionCount === 1 ? '我明白，跳过这题，继续下一步' : '我明白，跳过这组题目，继续下一步'
    }
    if (entry.questionCount === 1) {
      const sel = entry.selections[0]
      return sel ? `${sel.letter}. ${sel.text}` : '我明白，跳过这题，继续下一步'
    }
    return formatBatchAnswers(entry.selections)
  }

  if (entries.every(e => e.status === 'skipped')) {
    return '我明白，跳过本轮全部题目，继续下一步'
  }

  if (entries.every(e => e.questionCount === 1)) {
    const lines = entries.map((entry, idx) => {
      const sel = entry.status === 'submitted' ? entry.selections[0] : null
      return sel ? `${idx + 1}. ${sel.letter}. ${sel.text}` : `${idx + 1}. （跳过）`
    })
    return ['我的作答：', ...lines].join('\n')
  }

  const lines: string[] = ['我的作答：']
  entries.forEach((entry, idx) => {
    const label = entry.sharedInstruction
      ? `【第 ${idx + 1} 组：${entry.sharedInstruction}】`
      : `【第 ${idx + 1} 组】`
    if (entry.status === 'skipped') {
      lines.push(`${label}跳过`)
      return
    }
    lines.push(label)
    entry.selections.forEach((sel, qIdx) => {
      lines.push(sel ? `${qIdx + 1}. ${sel.letter}. ${sel.text}` : `${qIdx + 1}. （跳过）`)
    })
  })
  return lines.join('\n')
}

export function ensureAskCardStyle(): void {
  if (document.getElementById(ASK_STYLE_ID)) return
  const style = document.createElement('style')
  style.id = ASK_STYLE_ID
  style.textContent = ASK_CARD_CSS
  document.documentElement.appendChild(style)
}

function appendStemContent(container: HTMLElement, text: string): void {
  BLANK_RE.lastIndex = 0
  let lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = BLANK_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      container.appendChild(document.createTextNode(text.slice(lastIndex, match.index)))
    }
    const blank = document.createElement('span')
    blank.className = 'lh-ask-blank'
    blank.textContent = '____'
    container.appendChild(blank)
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < text.length) {
    container.appendChild(document.createTextNode(text.slice(lastIndex)))
  }
}

function buildOptionButton(
  opt: string,
  idx: number,
  onClick: () => void,
): HTMLButtonElement {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'lh-ask-opt'
  const key = document.createElement('span')
  key.className = 'lh-ask-key'
  key.textContent = String.fromCharCode(65 + idx)
  const text = document.createElement('span')
  text.className = 'lh-ask-text'
  text.textContent = opt
  btn.append(key, text)
  btn.onclick = onClick
  return btn
}

function getCoordinator(root: Element): ResponseQuizCoordinator {
  let state = responseCoordinators.get(root)
  if (!state) {
    state = { cards: [], sent: false }
    responseCoordinators.set(root, state)
  }
  return state
}

function reconcileResponse(state: ResponseQuizCoordinator, onPick: (answerText: string) => void): void {
  state.cards = state.cards.filter(c => c.card.isConnected)
  state.cards.sort((a, b) => {
    if (a.card === b.card) return 0
    const pos = a.card.compareDocumentPosition(b.card)
    return pos & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
  })
  const totalCount = state.cards.length
  const doneCount = state.cards.filter(c => c.getStatus() !== 'pending').length

  if (totalCount > 0 && doneCount === totalCount && !state.sent) {
    state.sent = true
    for (const c of state.cards) c.syncUi(doneCount, totalCount, true)
    const entries: CardSubmissionEntry[] = state.cards.map(c => ({
      sharedInstruction: c.sharedInstruction,
      questionCount: c.questionCount,
      status: c.getStatus() === 'skipped' ? 'skipped' : 'submitted',
      selections: c.getSelections(),
    }))
    onPick(formatResponseAnswers(entries))
    return
  }

  for (const c of state.cards) c.syncUi(doneCount, totalCount, state.sent)
}

/** Upgrade `lh-ask` / quiz JSON code blocks into compact cards with pre-select & per-response batch submit. */
export function upgradeAskCards(onPick: (answerText: string) => void): void {
  const candidates = document.querySelectorAll<HTMLElement>('pre code, code.language-lh-ask, pre')
  const touchedCoordinators = new Set<ResponseQuizCoordinator>()

  for (const el of candidates) {
    if (!el.isConnected) continue
    const host = (el.closest('code-block, .code-block') as HTMLElement | null)
      ?? el.closest('pre')
      ?? el
    if (!host.isConnected || host.dataset.lhAsk === '1' || host.closest('#lh-folders-root')) continue
    const group = parseAskPayload(el.textContent ?? '', el.classList.contains('language-lh-ask'))
    if (!group) continue

    ensureAskCardStyle()
    host.dataset.lhAsk = '1'

    const responseRoot = host.closest('model-response, [data-message-author-role="model"]')
      ?? host.parentElement
      ?? document.body
    const hostW = host.getBoundingClientRect().width
    const innerW = hostW >= 320 ? hostW - 28 : DEFAULT_CONTAINER_WIDTH_PX

    const card = document.createElement('div')
    card.className = 'lh-ask-card'
    card.dataset.lhAsk = '1'

    const isBatch = group.questions.length > 1
    const total = group.questions.length
    const selections: Array<{ letter: string; text: string } | null> = new Array(total).fill(null)
    const optionButtons: HTMLButtonElement[] = []
    let status: 'pending' | 'submitted' | 'skipped' = 'pending'
    let progressBadge: HTMLSpanElement | null = null

    if (group.sharedInstruction || isBatch) {
      const header = document.createElement('div')
      header.className = 'lh-ask-header'
      const inst = document.createElement('div')
      inst.className = 'lh-ask-inst'
      inst.textContent = group.sharedInstruction ?? ''
      header.appendChild(inst)
      if (isBatch) {
        progressBadge = document.createElement('span')
        progressBadge.className = 'lh-ask-progress'
        progressBadge.textContent = `0 / ${total} 已选`
        header.appendChild(progressBadge)
      }
      card.appendChild(header)
    }

    const skipBtn = document.createElement('button')
    skipBtn.type = 'button'
    skipBtn.className = 'lh-ask-skip'
    skipBtn.textContent = '我明白，跳过'

    const undoBtn = document.createElement('button')
    undoBtn.type = 'button'
    undoBtn.className = 'lh-ask-undo'
    undoBtn.textContent = '修改'
    undoBtn.style.display = 'none'

    const submitBtn = document.createElement('button')
    submitBtn.type = 'button'
    submitBtn.className = 'lh-ask-submit'

    const coordinator = getCoordinator(responseRoot)

    const syncLocalUi = (doneCount: number, totalCount: number, sent: boolean): void => {
      const selectedCount = selections.filter(Boolean).length
      if (progressBadge) progressBadge.textContent = `${selectedCount} / ${total} 已选`

      if (status === 'pending') {
        for (const b of optionButtons) b.disabled = false
        skipBtn.disabled = false
        skipBtn.classList.remove('lh-selected')
        skipBtn.textContent = '我明白，跳过'
        undoBtn.style.display = 'none'
        submitBtn.classList.remove('lh-waiting', 'lh-submitted')

        if (!isBatch) {
          const hasSelection = selectedCount > 0
          submitBtn.disabled = !hasSelection
          submitBtn.textContent = '提交'
          submitBtn.classList.toggle('lh-ready', hasSelection)
        } else if (selectedCount === 0) {
          submitBtn.disabled = true
          submitBtn.classList.remove('lh-ready')
          submitBtn.textContent = `提交 (0/${total})`
        } else if (selectedCount < total) {
          submitBtn.disabled = false
          submitBtn.classList.remove('lh-ready')
          submitBtn.textContent = `提交已选 (${selectedCount}/${total})`
        } else {
          submitBtn.disabled = false
          submitBtn.classList.add('lh-ready')
          submitBtn.textContent = `提交 (${total}/${total})`
        }
        return
      }

      for (const b of optionButtons) b.disabled = true
      skipBtn.disabled = true
      submitBtn.disabled = true
      submitBtn.classList.remove('lh-ready')

      if (sent) {
        undoBtn.style.display = 'none'
        if (status === 'submitted') {
          skipBtn.classList.remove('lh-selected')
          skipBtn.textContent = '我明白，跳过'
          submitBtn.classList.remove('lh-waiting')
          submitBtn.classList.add('lh-submitted')
          submitBtn.textContent = '已发送 ✓'
        } else {
          skipBtn.classList.add('lh-selected')
          skipBtn.textContent = '已跳过'
          submitBtn.classList.remove('lh-waiting', 'lh-submitted')
          submitBtn.textContent = '提交'
        }
        return
      }

      undoBtn.style.display = ''
      if (status === 'submitted') {
        skipBtn.classList.remove('lh-selected')
        skipBtn.textContent = '我明白，跳过'
        submitBtn.classList.remove('lh-submitted')
        submitBtn.classList.add('lh-waiting')
        submitBtn.textContent = `已提交 (${doneCount}/${totalCount})`
      } else {
        skipBtn.classList.add('lh-selected')
        skipBtn.textContent = `已跳过 (${doneCount}/${totalCount})`
        submitBtn.classList.remove('lh-waiting', 'lh-submitted')
        submitBtn.textContent = '提交'
      }
    }

    if (!isBatch) {
      const item = group.questions[0]
      const stem = document.createElement('div')
      stem.className = 'lh-ask-q'
      stem.style.marginBottom = '7px'
      appendStemContent(stem, item.question)
      card.appendChild(stem)

      const layout = computeOptionLayout(item.options, innerW)
      const list = document.createElement('div')
      list.className = `lh-ask-opts ${LAYOUT_CLASS_MAP[layout]}`
      list.dataset.lhLayout = layout

      const rowButtons: HTMLButtonElement[] = []
      item.options.forEach((opt, idx) => {
        const letter = String.fromCharCode(65 + idx)
        const btn = buildOptionButton(opt, idx, () => {
          if (status !== 'pending' || coordinator.sent) return
          for (const rb of rowButtons) rb.classList.remove('lh-selected')
          btn.classList.add('lh-selected')
          selections[0] = { letter, text: opt }
          syncLocalUi(
            coordinator.cards.filter(c => c.getStatus() !== 'pending').length,
            coordinator.cards.length,
            coordinator.sent,
          )
        })
        rowButtons.push(btn)
        optionButtons.push(btn)
        list.appendChild(btn)
      })
      card.appendChild(list)
    } else {
      const itemsWrap = document.createElement('div')
      itemsWrap.className = 'lh-ask-items'

      group.questions.forEach((item, qIdx) => {
        const block = document.createElement('div')
        block.className = 'lh-ask-item'

        if (item.instruction) {
          const subInst = document.createElement('div')
          subInst.className = 'lh-ask-sub-inst'
          subInst.textContent = item.instruction
          block.appendChild(subInst)
        }

        const qRow = document.createElement('div')
        qRow.className = 'lh-ask-q-row'
        const numBadge = document.createElement('span')
        numBadge.className = 'lh-ask-num'
        numBadge.textContent = String(qIdx + 1)
        const qStem = document.createElement('div')
        qStem.className = 'lh-ask-q'
        appendStemContent(qStem, item.question)
        qRow.append(numBadge, qStem)
        block.appendChild(qRow)

        const layout = computeOptionLayout(item.options, innerW)
        const list = document.createElement('div')
        list.className = `lh-ask-opts ${LAYOUT_CLASS_MAP[layout]}`
        list.dataset.lhLayout = layout

        const rowButtons: HTMLButtonElement[] = []
        item.options.forEach((opt, oIdx) => {
          const letter = String.fromCharCode(65 + oIdx)
          const btn = buildOptionButton(opt, oIdx, () => {
            if (status !== 'pending' || coordinator.sent) return
            for (const rb of rowButtons) rb.classList.remove('lh-selected')
            btn.classList.add('lh-selected')
            selections[qIdx] = { letter, text: opt }
            numBadge.classList.add('lh-answered')
            syncLocalUi(
              coordinator.cards.filter(c => c.getStatus() !== 'pending').length,
              coordinator.cards.length,
              coordinator.sent,
            )
          })
          rowButtons.push(btn)
          optionButtons.push(btn)
          list.appendChild(btn)
        })
        block.appendChild(list)
        itemsWrap.appendChild(block)
      })
      card.appendChild(itemsWrap)
    }

    skipBtn.onclick = () => {
      if (status !== 'pending' || coordinator.sent) return
      status = 'skipped'
      reconcileResponse(coordinator, onPick)
    }

    submitBtn.onclick = () => {
      if (status !== 'pending' || coordinator.sent || selections.every(s => s === null)) return
      status = 'submitted'
      reconcileResponse(coordinator, onPick)
    }

    undoBtn.onclick = () => {
      if (coordinator.sent || status === 'pending') return
      status = 'pending'
      reconcileResponse(coordinator, onPick)
    }

    const footer = document.createElement('div')
    footer.className = isBatch ? 'lh-ask-footer' : 'lh-ask-footer lh-single'
    footer.append(undoBtn, skipBtn, submitBtn)
    card.appendChild(footer)

    const controller: CardController = {
      card,
      sharedInstruction: group.sharedInstruction,
      questionCount: total,
      getSelections: () => selections.map(s => (s ? { ...s } : null)),
      getStatus: () => status,
      syncUi: syncLocalUi,
    }
    coordinator.cards.push(controller)
    touchedCoordinators.add(coordinator)

    host.replaceWith(card)
  }

  for (const coordinator of touchedCoordinators) {
    reconcileResponse(coordinator, onPick)
  }
}
