/**
 * Lightweight hover-to-copy LaTeX helper for rendered math formulas on gemini.google.com.
 * Uses a SINGLE reusable floating pill button (zero DOM bloat inside math-heavy responses).
 */

const STYLE_ID = 'lh-math-copy-style'
const BTN_ID = 'lh-math-copy-btn'
const MATH_SELECTOR = '[data-math], .math-block, .math-inline, .katex-display, .katex, mjx-container'

const MATH_CSS = `
#${BTN_ID} {
  position: fixed; z-index: 2147483635; display: none;
  padding: 3px 8px; border-radius: 7px;
  border: 1px solid rgba(138,180,248,0.45);
  background: rgba(20,23,30,0.96); color: #d3e3fd;
  font: 11px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
  box-shadow: 0 4px 14px rgba(0,0,0,0.42);
  cursor: pointer; white-space: nowrap;
  transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
}
#${BTN_ID}:hover {
  background: rgba(59,130,246,0.34); color: #ffffff; border-color: rgba(138,180,248,0.75);
}
#${BTN_ID}.lh-copied {
  background: rgba(34,197,94,0.26); border-color: rgba(74,222,128,0.65); color: #bbf7d0;
}
.lh-math-hover {
  background-color: rgba(138,180,248,0.14) !important;
  outline: 1px solid rgba(138,180,248,0.42) !important;
  outline-offset: 2px;
  border-radius: 8px;
  transition: background-color 120ms ease, outline-color 120ms ease;
}
.lh-math-inline-hover {
  cursor: pointer !important;
}
.lh-math-copied {
  background-color: rgba(34,197,94,0.16) !important;
  outline: 1px solid rgba(74,222,128,0.62) !important;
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
      if (node.matches('.math-block, .katex-display') || w >= bestW) {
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

  const btn = document.createElement('button')
  btn.id = BTN_ID
  btn.type = 'button'
  btn.textContent = '复制公式'
  document.documentElement.appendChild(btn)

  let activeEl: HTMLElement | null = null
  let activeLatex = ''
  let hideTimer: number | undefined
  let resetTimer: number | undefined

  const cancelHide = (): void => {
    if (hideTimer !== undefined) { clearTimeout(hideTimer); hideTimer = undefined }
  }

  const hideNow = (): void => {
    if (activeEl) {
      activeEl.classList.remove('lh-math-hover', 'lh-math-inline-hover')
    }
    activeEl = null
    activeLatex = ''
    btn.style.display = 'none'
  }

  const scheduleHide = (): void => {
    cancelHide()
    hideTimer = window.setTimeout(hideNow, 220)
  }

  const isBlockMath = (el: HTMLElement): boolean => {
    if (el.matches('.math-block, .katex-display')) return true
    if (el.matches('.math-inline') || el.closest('.math-inline')) return false
    const cs = getComputedStyle(el)
    return cs.display === 'block' || cs.display === 'flex'
  }

  const placePill = (el: HTMLElement, insideRight: boolean): void => {
    const rect = el.getBoundingClientRect()
    btn.style.display = 'block'
    const bw = btn.offsetWidth || 64
    const bh = btn.offsetHeight || 22
    const left = insideRight
      ? Math.min(window.innerWidth - bw - 8, Math.max(8, rect.right - bw - 8))
      : Math.min(window.innerWidth - bw - 8, Math.max(8, rect.right + 6))
    const top = Math.min(
      window.innerHeight - bh - 8,
      Math.max(8, rect.top + (rect.height - bh) / 2),
    )
    btn.style.left = `${left}px`
    btn.style.top = `${top}px`
  }

  const flashCopied = (el: HTMLElement, hideAfter: boolean): void => {
    btn.textContent = '已复制 ✓'
    btn.classList.add('lh-copied')
    placePill(el, isBlockMath(el))
    if (resetTimer !== undefined) clearTimeout(resetTimer)
    resetTimer = window.setTimeout(() => {
      btn.textContent = '复制公式'
      btn.classList.remove('lh-copied')
      if (hideAfter) btn.style.display = 'none'
    }, 1100)
  }

  const flashBlockCopied = (el: HTMLElement): void => {
    btn.style.display = 'none'
    btn.classList.remove('lh-copied')
    el.classList.remove('lh-math-copied')
    void el.offsetWidth
    el.classList.add('lh-math-copied')
    window.setTimeout(() => { el.classList.remove('lh-math-copied') }, 900)
  }

  const showFor = (el: HTMLElement): void => {
    const latex = extractLatex(el)
    if (!latex) return
    cancelHide()
    if (activeEl && activeEl !== el) {
      activeEl.classList.remove('lh-math-hover', 'lh-math-inline-hover')
    }
    activeEl = el
    activeLatex = latex
    el.classList.add('lh-math-hover', 'lh-math-inline-hover')
    // Never show persistent "复制公式" or "已复制" pills inside display/block formulas.
    if (!btn.classList.contains('lh-copied')) {
      btn.style.display = 'none'
    }
  }

  btn.addEventListener('pointerenter', cancelHide)
  btn.addEventListener('pointerleave', scheduleHide)
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (!activeLatex || !activeEl) return
    const target = activeEl
    void copyText(activeLatex).then((ok) => {
      if (!ok) return
      if (isBlockMath(target)) flashBlockCopied(target)
      else flashCopied(target, false)
    })
  })

  document.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null
    if (!target || target === btn || target.closest('#lh-drawer-host, #lh-folders-root')) return
    const outer = findWidestMathContainer(target)
    if (!outer) return
    const latex = extractLatex(outer)
    if (!latex) return
    e.stopPropagation()
    void copyText(latex).then((ok) => {
      if (!ok) return
      if (isBlockMath(outer)) flashBlockCopied(outer)
      else flashCopied(outer, true)
    })
  }, true)

  document.addEventListener('pointerover', (e) => {
    const target = e.target as HTMLElement | null
    if (!target || target === btn || target.closest('#lh-drawer-host, #lh-folders-root')) return
    const outer = findWidestMathContainer(target)
    if (!outer) return
    showFor(outer)
  }, true)

  document.addEventListener('pointerout', (e) => {
    const target = e.target as HTMLElement | null
    const related = e.relatedTarget as HTMLElement | null
    if (related === btn) return
    if (activeEl && target && activeEl.contains(target) && (!related || !activeEl.contains(related))) {
      scheduleHide()
    }
  }, true)

  window.addEventListener('scroll', hideNow, true)
}
