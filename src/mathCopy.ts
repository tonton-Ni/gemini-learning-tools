/**
 * Lightweight click-to-copy LaTeX helper for rendered math formulas on gemini.google.com.
 * Zero floating buttons/pills: hover shows a blue highlight, click copies LaTeX and turns green briefly.
 */

const STYLE_ID = 'lh-math-copy-style'
const MATH_SELECTOR = '[data-math], math-block, math-inline, .math-block, .math-inline, .katex-display, .katex, mjx-container'

const MATH_CSS = `
.lh-math-hover {
  background-color: rgba(138,180,248,0.14) !important;
  outline: 1px solid rgba(138,180,248,0.42) !important;
  outline-offset: 2px;
  border-radius: 8px;
  cursor: pointer !important;
  transition: background-color 120ms ease, outline-color 120ms ease;
}
.lh-math-copied,
.lh-math-hover.lh-math-copied {
  background-color: rgba(34,197,94,0.18) !important;
  outline: 1px solid rgba(74,222,128,0.68) !important;
  outline-offset: 2px;
  border-radius: 8px;
  transition: background-color 140ms ease, outline-color 140ms ease;
}
`

function findWidestMathContainer(target: HTMLElement): HTMLElement | null {
  const first = target.closest<HTMLElement>(MATH_SELECTOR)
  if (!first) return null
  let best = first
  let bestW = first.getBoundingClientRect().width
  let node: HTMLElement | null = first.parentElement
  while (node) {
    if (node.matches(MATH_SELECTOR)) {
      const w = node.getBoundingClientRect().width
      if (node.matches('math-block, .math-block, .katex-display') || w >= bestW) {
        best = node
        bestW = w
      }
    }
    node = node.parentElement
  }
  return best
}

function extractLatex(el: HTMLElement): string | null {
  const direct = el.getAttribute('data-math')
  if (direct && direct.trim()) return direct.trim()

  const nestedMath = el.querySelector<HTMLElement>('[data-math]')
  const nestedVal = nestedMath?.getAttribute('data-math')
  if (nestedVal && nestedVal.trim()) return nestedVal.trim()

  const ann = el.querySelector('annotation[encoding="application/x-tex"]')
  if (ann?.textContent && ann.textContent.trim()) return ann.textContent.trim()

  const aria = el.getAttribute('aria-label')
  if (aria && aria.trim() && !/^(math|formula|公式)$/i.test(aria.trim())) return aria.trim()

  return null
}

function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(() => true).catch(() => fallbackCopy(text))
  }
  return Promise.resolve(fallbackCopy(text))
}

function fallbackCopy(text: string): boolean {
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  } catch {
    return false
  }
}

let initialized = false

export function initMathCopy(): void {
  if (initialized) return
  initialized = true

  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = MATH_CSS
    document.documentElement.appendChild(style)
  }

  let activeEl: HTMLElement | null = null
  let hideTimer: number | undefined
  const copiedTimers = new WeakMap<HTMLElement, number>()

  const cancelHide = (): void => {
    if (hideTimer !== undefined) { clearTimeout(hideTimer); hideTimer = undefined }
  }

  const hideNow = (): void => {
    if (activeEl) activeEl.classList.remove('lh-math-hover')
    activeEl = null
  }

  const scheduleHide = (): void => {
    cancelHide()
    hideTimer = window.setTimeout(hideNow, 220)
  }

  const flashCopiedGreen = (el: HTMLElement): void => {
    const prev = copiedTimers.get(el)
    if (prev !== undefined) clearTimeout(prev)
    el.classList.add('lh-math-copied')
    const timer = window.setTimeout(() => {
      el.classList.remove('lh-math-copied')
      copiedTimers.delete(el)
    }, 900)
    copiedTimers.set(el, timer)
  }

  const showFor = (el: HTMLElement): void => {
    if (!extractLatex(el)) return
    cancelHide()
    if (activeEl && activeEl !== el) activeEl.classList.remove('lh-math-hover')
    activeEl = el
    el.classList.add('lh-math-hover')
  }

  document.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null
    if (!target || target.closest('#lh-drawer-host, #lh-folders-root')) return
    const outer = findWidestMathContainer(target)
    if (!outer) return
    const latex = extractLatex(outer)
    if (!latex) return
    e.stopPropagation()
    void copyText(latex).then((ok) => {
      if (ok) flashCopiedGreen(outer)
    })
  }, true)

  document.addEventListener('pointerover', (e) => {
    const target = e.target as HTMLElement | null
    if (!target || target.closest('#lh-drawer-host, #lh-folders-root')) return
    const outer = findWidestMathContainer(target)
    if (!outer) return
    showFor(outer)
  }, true)

  document.addEventListener('pointerout', (e) => {
    const target = e.target as HTMLElement | null
    const related = e.relatedTarget as HTMLElement | null
    if (activeEl && target && activeEl.contains(target) && (!related || !activeEl.contains(related))) {
      scheduleHide()
    }
  }, true)

  window.addEventListener('scroll', hideNow, true)
}
