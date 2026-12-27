/**
 * Idempotent Shadow DOM drawer host with lazy React + Canvas mounting.
 * Renders only a tiny right-edge handle pill until first open (handle click,
 * extension icon click, or `Alt+G`). Zero iframes, strictly px CSS, full key isolation.
 */
import { Component, StrictMode } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import drawerCss from './drawer.css'
import { DrawerApp } from './DrawerApp.tsx'
import type { BridgeSettings, DrawerLayoutMode, LearnMode, PendingFork } from '../types.ts'
import { DEFAULT_SETTINGS } from '../types.ts'

class DrawerErrorBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state: { error: string | null } = { error: null }
  static getDerivedStateFromError(err: Error): { error: string } {
    return { error: err?.message || String(err) }
  }
  render(): ReactNode {
    if (this.state.error) {
      return (
        <div style={{ padding: '16px', color: '#fca5a5', fontSize: '12px', lineHeight: '1.6' }}>
          <div style={{ fontWeight: 600, marginBottom: '6px' }}>抽屉视图遇到异常</div>
          <div style={{ color: '#9ca3af', wordBreak: 'break-word', marginBottom: '10px' }}>{this.state.error}</div>
          <button
            type="button"
            onClick={() => { this.setState({ error: null }) }}
            style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid rgba(255,255,255,0.2)', background: 'rgba(255,255,255,0.08)', color: '#fff', cursor: 'pointer' }}
          >
            恢复视图
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

const HOST_ID = 'lh-drawer-host'
const PUSH_STYLE_ID = 'lh-drawer-push-style'
const MIN_WIDTH = 280
const MAX_WIDTH = 560

const PUSH_PAGE_CSS = `
:root {
  --lh-drawer-width: 0px;
}
html.lh-drawer-pushed {
  overflow-x: hidden !important;
}
html.lh-drawer-pushed body {
  position: relative !important;
  width: calc(100vw - var(--lh-drawer-width, 0px)) !important;
  max-width: calc(100vw - var(--lh-drawer-width, 0px)) !important;
  height: 100vh !important;
  margin-right: var(--lh-drawer-width, 0px) !important;
  overflow: hidden !important;
  box-sizing: border-box !important;
  /* Make body the containing block for ALL of Gemini's position:fixed headers/composers.
     #lh-drawer-host and #lh-mode-picker sit directly under <html>, so they stay unaffected. */
  transform: translateZ(0) !important;
  transition: width 80ms ease-out, max-width 80ms ease-out, margin-right 80ms ease-out;
}
html.lh-drawer-pushed.lh-drawer-resizing body,
html.lh-drawer-pushed.lh-drawer-resizing #lh-drawer-host {
  transition: none !important;
}
html.lh-drawer-pushed body > :not(#lh-folder-popup) {
  max-width: 100% !important;
  min-width: 0 !important;
  box-sizing: border-box !important;
}
html.lh-drawer-pushed .table-container,
html.lh-drawer-pushed table-block,
html.lh-drawer-pushed .markdown-main-panel table {
  max-width: 100% !important;
  overflow-x: auto !important;
}
`

function ensurePushStyle(): void {
  if (document.getElementById(PUSH_STYLE_ID)) return
  const style = document.createElement('style')
  style.id = PUSH_STYLE_ID
  style.textContent = PUSH_PAGE_CSS
  document.documentElement.appendChild(style)
}

export interface DrawerController {
  ensureMounted(): void
  toggle(): void
  open(): void
  close(): void
  setLearnEnabled(enabled: boolean): void
  setMode(mode: LearnMode, locked: boolean): void
}

export function createDrawerController(callbacks: {
  onFillPrompt: (text: string, submit?: boolean) => boolean
  onCaptureCurrentTurn: () => Promise<boolean>
  onToggleCleanUi: (enabled: boolean) => void
  onForkNewChat: (fork: PendingFork) => void
}): DrawerController {
  let isOpen = false
  let learnEnabled = true
  let currentMode: LearnMode = DEFAULT_SETTINGS.mode
  let currentLocked = false
  let reactMounted = false
  let reactRoot: Root | null = null
  let width = DEFAULT_SETTINGS.drawerWidth
  let layoutMode: DrawerLayoutMode = DEFAULT_SETTINGS.drawerMode
  let handleEl: HTMLButtonElement | null = null
  let drawerEl: HTMLDivElement | null = null
  let mountEl: HTMLDivElement | null = null

  const applyBodyPush = (): void => {
    ensurePushStyle()
    const html = document.documentElement
    const activePush = isOpen && layoutMode === 'push'
    const nextWidth = activePush ? `${width}px` : '0px'
    if (html.style.getPropertyValue('--lh-drawer-width') !== nextWidth) {
      html.style.setProperty('--lh-drawer-width', nextWidth)
    }
    if (html.classList.contains('lh-drawer-pushed') !== activePush) {
      html.classList.toggle('lh-drawer-pushed', activePush)
    }
    window.dispatchEvent(new CustomEvent('lh-drawer-layout'))
  }

  const applyVisualState = (): void => {
    if (drawerEl) {
      drawerEl.style.width = `${width}px`
      drawerEl.classList.toggle('lh-closed', !isOpen)
    }
    if (handleEl) {
      handleEl.classList.toggle('lh-hidden', isOpen)
      handleEl.classList.toggle('lh-dim', !learnEnabled)
    }
    applyBodyPush()
  }

  const handleChangeLayoutMode = (nextMode: DrawerLayoutMode): void => {
    if (layoutMode === nextMode) return
    layoutMode = nextMode
    applyBodyPush()
  }

  const handleClose = (): void => {
    close()
  }

  const renderReact = (): void => {
    if (!reactRoot) return
    reactRoot.render(
      <StrictMode>
        <DrawerErrorBoundary>
          <DrawerApp
            modeOverride={currentMode}
            modeLocked={currentLocked}
            onFillPrompt={callbacks.onFillPrompt}
            onCaptureCurrentTurn={callbacks.onCaptureCurrentTurn}
            onToggleCleanUi={callbacks.onToggleCleanUi}
            onChangeLayoutMode={handleChangeLayoutMode}
            onForkNewChat={callbacks.onForkNewChat}
            onClose={handleClose}
          />
        </DrawerErrorBoundary>
      </StrictMode>,
    )
  }

  const mountReactLazy = (): void => {
    if (reactMounted || !mountEl) return
    reactMounted = true
    reactRoot = createRoot(mountEl)
    renderReact()
  }

  const open = (): void => {
    ensureMounted()
    mountReactLazy()
    isOpen = true
    applyVisualState()
  }

  const close = (): void => {
    isOpen = false
    applyVisualState()
  }

  const toggle = (): void => {
    if (isOpen) close()
    else open()
  }

  const ensureMounted = (): void => {
    if (document.getElementById(HOST_ID)) return
    const host = document.createElement('div')
    host.id = HOST_ID
    const shadow = host.attachShadow({ mode: 'open' })

    const style = document.createElement('style')
    style.textContent = drawerCss
    shadow.appendChild(style)

    const handle = document.createElement('button')
    handle.type = 'button'
    handle.className = 'lh-handle'
    handle.title = '展开 Learn Harness 认知抽屉 (左 Alt)'
    handle.setAttribute('aria-label', '展开 Learn Harness 认知抽屉')
    handle.onclick = () => { open() }
    shadow.appendChild(handle)
    handleEl = handle

    const drawer = document.createElement('div')
    drawer.className = 'lh-drawer lh-closed'
    drawer.style.width = `${width}px`
    // Isolate all key events inside the drawer so typing cwd never triggers Gemini shortcuts.
    const isolateKey = (e: KeyboardEvent): void => {
      if (e.type === 'keydown' && e.key === 'Escape') {
        e.stopPropagation()
        close()
        return
      }
      e.stopPropagation()
    }
    drawer.addEventListener('keydown', isolateKey)
    drawer.addEventListener('keyup', isolateKey)
    drawer.addEventListener('keypress', isolateKey)

    const grip = document.createElement('div')
    grip.className = 'lh-resize-grip'
    grip.title = '拖拽调整宽度'
    grip.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0) return
      e.preventDefault()
      grip.classList.add('lh-dragging')
      document.documentElement.classList.add('lh-drawer-resizing')
      const startX = e.clientX
      const startW = width
      const onMove = (me: PointerEvent): void => {
        width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(startW + (startX - me.clientX))))
        applyVisualState()
      }
      const onUp = (): void => {
        grip.classList.remove('lh-dragging')
        document.documentElement.classList.remove('lh-drawer-resizing')
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        void chrome.runtime.sendMessage({ type: 'SAVE_SETTINGS', patch: { drawerWidth: width } }).catch(() => {})
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
    })
    drawer.appendChild(grip)

    const mount = document.createElement('div')
    mount.className = 'lh-mount'
    drawer.appendChild(mount)
    shadow.appendChild(drawer)

    drawerEl = drawer
    mountEl = mount
    document.documentElement.appendChild(host)

    // Hydrate persisted width & layout mode lazily (without mounting React yet).
    void (chrome.runtime.sendMessage({ type: 'GET_SETTINGS' }) as Promise<BridgeSettings | undefined>)
      .then((s) => {
        if (!s) return
        if (typeof s.drawerWidth === 'number') width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, s.drawerWidth))
        layoutMode = s.drawerMode === 'overlay' ? 'overlay' : 'push'
        applyVisualState()
      })
      .catch(() => {})
  }

  const setLearnEnabled = (enabled: boolean): void => {
    learnEnabled = enabled
    if (!enabled && isOpen) isOpen = false
    applyVisualState()
  }

  const setMode = (mode: LearnMode, locked: boolean): void => {
    if (currentMode === mode && currentLocked === locked) return
    currentMode = mode
    currentLocked = locked
    if (reactMounted) renderReact()
  }

  return { ensureMounted, toggle, open, close, setLearnEnabled, setMode }
}
