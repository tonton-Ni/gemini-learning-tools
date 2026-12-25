/**
 * Single sleek `Deep` / `Sys` pre-selection pill anchored on the right side of
 * Gemini's composer toolbar (beside the send / mic / model controls) so it never
 * overlaps the typing cursor. Strictly px units, `lh-` namespace, click to toggle,
 * disappears the instant the first message is sent.
 */
import { findInput, findSendButton } from './adapter.ts'
import type { LearnMode } from './types.ts'

const STYLE_ID = 'lh-mode-picker-style'
const PICKER_ID = 'lh-mode-picker'

const PICKER_CSS = `
#${PICKER_ID} {
  position: fixed;
  z-index: 2147483630;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  font-family: "Google Sans", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
  font-size: 11px;
  font-weight: 500;
  line-height: 24px;
  letter-spacing: 0.2px;
  color: #f8fafc;
  cursor: pointer;
  white-space: nowrap;
  user-select: none;
  transform: translate(-100%, -50%);
  transition: background-color 140ms ease, border-color 140ms ease, filter 140ms ease;
}
#${PICKER_ID}:hover {
  filter: brightness(1.15);
}
#${PICKER_ID}.lh-mode-deep {
  background: rgba(45, 212, 191, 0.2);
  border-color: rgba(45, 212, 191, 0.45);
}
#${PICKER_ID}.lh-mode-sys {
  background: rgba(59, 130, 246, 0.24);
  border-color: rgba(96, 165, 250, 0.48);
}
`

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = PICKER_CSS
  document.documentElement.appendChild(style)
}

function findRightToolbarAnchor(): { left: number; top: number } | null {
  const input = findInput()
  if (!input) return null
  const composerRoot = (input.closest('input-area-v2, .input-area-container, form, [role="region"]') as HTMLElement | null)
    ?? input.parentElement?.parentElement?.parentElement
    ?? input.parentElement
  if (!composerRoot) return null

  const rootRect = composerRoot.getBoundingClientRect()
  if (rootRect.width === 0 || rootRect.height === 0) return null

  // Collect visible compact buttons on the right half of the composer (model picker / mic / send).
  // Skip wide wrapper containers so the pill hugs right beside `Helium 中` / mic / send.
  const controls = Array.from(composerRoot.querySelectorAll<HTMLElement>('button, [role="button"]'))
    .filter((el) => {
      if (el.id === PICKER_ID || el.closest(`#${PICKER_ID}`)) return false
      const r = el.getBoundingClientRect()
      return r.width > 12 && r.width < 220 && r.height > 12 && r.height < 64 && r.left > rootRect.left + rootRect.width * 0.5
    })

  if (controls.length > 0) {
    // Pick the leftmost visible button on the right-side toolbar cluster.
    controls.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
    const first = controls[0] as HTMLElement
    const r = first.getBoundingClientRect()
    return { left: Math.round(r.left - 8), top: Math.round(r.top + r.height / 2) }
  }

  const send = findSendButton()
  if (send) {
    const r = send.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) {
      return { left: Math.round(r.left - 8), top: Math.round(r.top + r.height / 2) }
    }
  }
  return { left: Math.round(rootRect.right - 96), top: Math.round(rootRect.top + rootRect.height / 2) }
}

export interface ModePickerController {
  sync(visible: boolean, mode: LearnMode): void
  remove(): void
}

export function createModePicker(onSelect: (mode: LearnMode) => void): ModePickerController {
  let currentMode: LearnMode = 'deep'

  const remove = (): void => {
    document.getElementById(PICKER_ID)?.remove()
  }

  const paint = (btn: HTMLElement, mode: LearnMode): void => {
    currentMode = mode
    const nextText = mode === 'deep' ? 'Deep' : 'Sys'
    if (btn.textContent !== nextText) btn.textContent = nextText
    const nextTitle = mode === 'deep'
      ? '当前为 Deep 深究（点击切换为 Sys 系统）'
      : '当前为 Sys 系统（点击切换为 Deep 深究）'
    if (btn.title !== nextTitle) btn.title = nextTitle
    const nextClass = mode === 'deep' ? 'lh-mode-deep' : 'lh-mode-sys'
    if (btn.className !== nextClass) btn.className = nextClass
  }

  const buildPicker = (mode: LearnMode): HTMLButtonElement => {
    const btn = document.createElement('button')
    btn.id = PICKER_ID
    btn.type = 'button'
    btn.setAttribute('aria-label', '切换新对话学习模式')
    btn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation() })
    btn.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation() })
    btn.addEventListener('keydown', (e) => { e.stopPropagation() })
    btn.addEventListener('keyup', (e) => { e.stopPropagation() })
    btn.onclick = (e) => {
      e.preventDefault()
      e.stopPropagation()
      onSelect(currentMode === 'deep' ? 'sys' : 'deep')
    }
    paint(btn, mode)
    return btn
  }

  return {
    remove,
    sync(visible: boolean, mode: LearnMode): void {
      if (!visible) { remove(); return }
      ensureStyle()
      let btn = document.getElementById(PICKER_ID)
      if (!btn) {
        btn = buildPicker(mode)
        document.documentElement.appendChild(btn)
      } else {
        paint(btn, mode)
      }
      const pos = findRightToolbarAnchor()
      if (!pos) {
        if (btn.style.display !== 'none') btn.style.display = 'none'
        return
      }
      const left = `${pos.left}px`
      const top = `${pos.top}px`
      if (btn.style.left !== left) btn.style.left = left
      if (btn.style.top !== top) btn.style.top = top
      if (btn.style.display !== 'inline-flex') btn.style.display = 'inline-flex'
    },
  }
}
