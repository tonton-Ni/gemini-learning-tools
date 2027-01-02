/**
 * Zero-injection content script for gemini.google.com:
 * - NEVER modifies user input text before sending
 * - NEVER strips or truncates user/assistant bubble text
 * - Silently syncs `<workspaceRoot>/_learn_harness_active.json` via `POST /api/learn-memory/sync-active`
 * - Preserves `after-turn` Reflector, `evidence_index.json`, folders, locked Deep/Sys, and Shadow DOM drawer
 */
import {
  countRenderedMessages,
  extractChatId,
  findInput,
  findSendButton,
  isBlankAppPath,
  isGenerating,
  readInputText,
  readLatestTurn,
  submitMessage,
  syncQuizButton,
  upgradeAskCards,
  writeInputText,
} from './adapter.ts'
import { createSidebarFolders, PENDING_FOLDER_KEY, PENDING_FOLDER_LEARN_KEY } from './sidebarFolders.ts'
import { createDrawerController } from './drawer/mount.tsx'
import { createModePicker } from './modePicker.ts'
import { upgradeChemCards } from './chemRenderer.ts'
import { consumePendingJump } from './jumpToEvidence.ts'
import { initMathCopy } from './mathCopy.ts'
import { initMcpActivityTimeline } from './mcpActivity.ts'
import { hasInjectedPrefix, hideInjectedPrefixesInDom, prependFirstTurnPrefix } from './promptInject.ts'
import type { FolderStore } from './folders.ts'
import type { BridgeMessage, LearnMode, PendingFork } from './types.ts'

const CLEAN_STYLE_ID = 'lh-clean-ui-style'
const CLEAN_CSS = `
  main footer, main [role="contentinfo"], [data-test-id*="promo"], [data-test-id*="upsell"], [aria-label*="Upgrade"] {
    display: none !important;
  }
  #lh-folders-root, [data-lh-folders="1"], #lh-drawer-host {
    display: block !important;
  }
`

let lastReportedKey = ''
let stableTimer: number | undefined
let lastObservedReply = ''
let lastChatId: string | null = null
let inLearningFolder = false

const activeLearnState: { enabled: boolean; cwd?: string } = { enabled: true }
let draftMode: LearnMode = 'deep'
let activeMode: LearnMode = 'deep'
let isModeLocked = false
let pendingPersistMode: LearnMode | null = null

const PENDING_FORK_KEY = 'lh_pending_fork'
const FORK_BANNER_ID = 'lh-fork-banner'
let pendingFork: PendingFork | null = null
let pendingForkedFrom: { chatId: string; turnHash: string } | null = null
let forkPreviewOpen = false

try {
  const rawFork = sessionStorage.getItem(PENDING_FORK_KEY)
  if (rawFork) pendingFork = JSON.parse(rawFork) as PendingFork
} catch { pendingFork = null }

function safeSend(msg: BridgeMessage): void {
  try {
    void chrome.runtime.sendMessage(msg).catch(() => {})
  } catch {
    // Extension context invalidated after hot-reload; ignore until tab refresh.
  }
}

function syncActivePointer(): void {
  const chatId = extractChatId(location.pathname) ?? undefined
  safeSend({
    type: 'SYNC_ACTIVE',
    enabled: activeLearnState.enabled,
    ...(activeLearnState.cwd ? { cwd: activeLearnState.cwd } : {}),
    ...(chatId ? { chatId } : {}),
    mode: activeMode,
    ...(pendingFork ? { hasPendingFork: true } : {}),
  })
}

function savePendingFork(next: PendingFork | null, clearRemote = false): void {
  pendingFork = next
  forkPreviewOpen = false
  try {
    if (next) sessionStorage.setItem(PENDING_FORK_KEY, JSON.stringify(next))
    else sessionStorage.removeItem(PENDING_FORK_KEY)
  } catch { /* ignore */ }
  if (clearRemote) {
    safeSend({ type: 'CLEAR_PENDING_FORK', ...(activeLearnState.cwd ? { cwd: activeLearnState.cwd } : {}) })
  }
  renderForkBanner()
  syncActivePointer()
}

function renderForkBanner(): void {
  const isBlank = isBlankAppPath() && countRenderedMessages() === 0
  const existing = document.getElementById(FORK_BANNER_ID)
  if (!pendingFork || !isBlank) {
    existing?.remove()
    return
  }
  const input = findInput()
  const hostContainer = (input?.closest('input-container, .input-area-container, form') as HTMLElement | null) ?? input?.parentElement
  if (!hostContainer || !hostContainer.parentElement) return
  let banner = existing
  if (!banner) {
    banner = document.createElement('div')
    banner.id = FORK_BANNER_ID
    banner.style.cssText = 'margin:0 auto 6px;max-width:760px;padding:6px 10px;border:1px solid rgba(96,165,250,0.32);border-radius:8px;background:rgba(19,22,30,0.92);color:#cbd5e1;font:11.5px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif;box-sizing:border-box;'
    hostContainer.parentElement.insertBefore(banner, hostContainer)
  }
  banner.innerHTML = ''
  const row = document.createElement('div')
  row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;'
  const text = document.createElement('span')
  text.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'
  text.textContent = `已继承片段：${pendingFork.nodeName} · 来自「${pendingFork.sourceChatTitle}」`
  const btns = document.createElement('span')
  btns.style.cssText = 'display:inline-flex;gap:6px;flex:none;'
  const viewBtn = document.createElement('button')
  viewBtn.type = 'button'; viewBtn.textContent = forkPreviewOpen ? '收起' : '查看'
  viewBtn.style.cssText = 'border:0;background:transparent;color:#93c5fd;font:inherit;cursor:pointer;padding:0 2px;'
  viewBtn.onclick = () => { forkPreviewOpen = !forkPreviewOpen; renderForkBanner() }
  const cancelBtn = document.createElement('button')
  cancelBtn.type = 'button'; cancelBtn.textContent = '取消'
  cancelBtn.style.cssText = 'border:0;background:transparent;color:#94a3b8;font:inherit;cursor:pointer;padding:0 2px;'
  cancelBtn.onclick = () => { savePendingFork(null, true) }
  btns.append(viewBtn, cancelBtn)
  row.append(text, btns)
  banner.appendChild(row)
  if (forkPreviewOpen) {
    const pre = document.createElement('div')
    pre.style.cssText = 'margin-top:5px;padding:5px 7px;border-radius:6px;background:rgba(255,255,255,0.04);color:#9aa3b2;font-size:11px;line-height:1.45;white-space:pre-wrap;'
    pre.textContent = pendingFork.preview
    banner.appendChild(pre)
  }
}

const modePicker = createModePicker((nextMode) => {
  if (isModeLocked) return
  draftMode = nextMode
  activeMode = nextMode
  safeSend({ type: 'SAVE_SETTINGS', patch: { mode: nextMode } })
  safeSend({ type: 'ACTIVE_MODE_CHANGED', mode: nextMode, locked: false })
  try { drawer.setMode(nextMode, false) } catch { /* ignore */ }
  syncModePickerVisibility()
  syncActivePointer()
})

let isInjectingSend = false

function hasPendingLearningContext(): boolean {
  if (pendingFork) return true
  try {
    const folderId = sessionStorage.getItem(PENDING_FOLDER_KEY)
    const learnFlag = sessionStorage.getItem(PENDING_FOLDER_LEARN_KEY)
    return Boolean(folderId) && learnFlag !== '0'
  } catch {
    return false
  }
}

function shouldInjectFirstTurnPrefix(): boolean {
  return isBlankAppPath() && countRenderedMessages() === 0 && activeLearnState.enabled && hasPendingLearningContext()
}

function tryInjectAndSend(input: HTMLElement): boolean {
  const raw = readInputText(input)
  if (!raw || hasInjectedPrefix(raw)) return false
  isInjectingSend = true
  const prevOpacity = input.style.opacity
  input.style.opacity = '0'
  try {
    writeInputText(input, prependFirstTurnPrefix(raw, activeMode))
    onUserSendTriggered()
  } catch {
    input.style.opacity = prevOpacity
    isInjectingSend = false
    return false
  }
  const triggerSend = (allowEnterFallback: boolean): void => {
    const btn = findSendButton()
    if (btn && !btn.disabled) {
      btn.click()
      return
    }
    if (allowEnterFallback) {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    }
  }
  window.setTimeout(() => {
    const btn = findSendButton()
    if (btn && !btn.disabled) {
      btn.click()
    } else {
      window.setTimeout(() => { triggerSend(true) }, 55)
    }
  }, 35)
  window.setTimeout(() => {
    input.style.opacity = prevOpacity
    isInjectingSend = false
  }, 180)
  return true
}

function syncModePickerVisibility(): void {
  const isBlankChat = isBlankAppPath() && countRenderedMessages() === 0
  const show = isBlankChat && !isModeLocked && activeLearnState.enabled && hasPendingLearningContext()
  modePicker.sync(show, activeMode)
}

const foldersUi = createSidebarFolders({
  loadStore: () => chrome.runtime.sendMessage({ type: 'GET_FOLDERS' }) as Promise<FolderStore>,
  saveStore: (store) => chrome.runtime.sendMessage({ type: 'SAVE_FOLDERS', store }) as Promise<FolderStore>,
  updateTitles: (patches) => chrome.runtime.sendMessage({ type: 'UPDATE_CHAT_TITLES', patches }) as Promise<FolderStore>,
  assignChat: (chatId, folderId, meta) => chrome.runtime.sendMessage({
    type: 'ASSIGN_CHAT',
    chatId,
    folderId,
    title: meta?.title,
    url: meta?.url,
  }) as Promise<FolderStore>,
  onStartNewChatInFolder: (folderId, enableLearn) => {
    isModeLocked = false
    pendingPersistMode = null
    activeLearnState.enabled = enableLearn
    inLearningFolder = enableLearn
    if (!enableLearn) modePicker.remove()
    drawer.setLearnEnabled(enableLearn)
    syncModePickerVisibility()
    syncActivePointer()
    safeSend({ type: 'FOLDER_NEW_CHAT', folderId })
  },
})

function setCleanUi(enabled: boolean): void {
  const existing = document.getElementById(CLEAN_STYLE_ID)
  if (!enabled) { existing?.remove(); return }
  if (existing) return
  const style = document.createElement('style')
  style.id = CLEAN_STYLE_ID
  style.textContent = CLEAN_CSS
  document.documentElement.appendChild(style)
}

function fillPromptDirect(text: string, submit = false): boolean {
  if (submit) return submitMessage(text)
  const input = findInput()
  if (!input) return false
  writeInputText(input, text)
  return true
}

async function captureCurrentTurnDirect(): Promise<boolean> {
  const turn = readLatestTurn()
  if (!turn || !turn.assistantReply) return false
  const chatId = extractChatId(location.pathname) ?? undefined
  const chatTitle = (document.title || '').replace(/\s*-\s*Gemini.*$/i, '').trim() || undefined
  const res = await chrome.runtime.sendMessage({
    type: 'AFTER_TURN',
    userInput: turn.userInput,
    assistantReply: turn.assistantReply,
    mode: activeMode,
    ...(chatId ? { chatId } : {}),
    ...(chatTitle ? { chatTitle } : {}),
  }).catch(() => ({ ok: false })) as { ok?: boolean }
  return res?.ok === true
}

function handleForkNewChat(fork: PendingFork): void {
  if (fork.boundCwd) activeLearnState.cwd = fork.boundCwd
  savePendingFork(fork, false)
  if (fork.suggestedMode === 'deep' || fork.suggestedMode === 'sys') {
    draftMode = fork.suggestedMode
    activeMode = fork.suggestedMode
    isModeLocked = false
    safeSend({ type: 'SAVE_SETTINGS', patch: { mode: fork.suggestedMode } })
    drawer.setMode(fork.suggestedMode, false)
  }
  if (fork.folderId) {
    try {
      sessionStorage.setItem(PENDING_FOLDER_KEY, fork.folderId)
      sessionStorage.setItem(PENDING_FOLDER_LEARN_KEY, '1')
    } catch { /* ignore */ }
  }
  const newChatBtn = document.querySelector<HTMLElement>(
    'button[aria-label*="New chat" i], button[aria-label*="新对话"], button[aria-label*="发起新对话"], a[href="/app"], a[href$="/app"]',
  )
  if (newChatBtn && !newChatBtn.closest('#lh-folders-root')) newChatBtn.click()
  else window.location.href = 'https://gemini.google.com/app'
}

const drawer = createDrawerController({
  onFillPrompt: fillPromptDirect,
  onCaptureCurrentTurn: captureCurrentTurnDirect,
  onToggleCleanUi: setCleanUi,
  onForkNewChat: handleForkNewChat,
})

function onUserSendTriggered(): void {
  // Silently refresh `_learn_harness_active.json` and lock mode only for learning-context new chats.
  if (!isModeLocked && isBlankAppPath() && activeLearnState.enabled && hasPendingLearningContext()) {
    isModeLocked = true
    activeMode = draftMode
    pendingPersistMode = activeMode
    modePicker.remove()
    drawer.setMode(activeMode, true)
  }
  if (pendingFork) {
    pendingForkedFrom = { chatId: pendingFork.sourceChatId, turnHash: pendingFork.sourceTurnHash }
  }
  window.dispatchEvent(new CustomEvent('lh-mcp-reset-turn'))
  syncActivePointer()
}

function checkChatRouteChanged(): void {
  const chatId = extractChatId(location.pathname)
  foldersUi.handleRouteChange(chatId)
  if (chatId === lastChatId) {
    syncModePickerVisibility()
    return
  }
  const prevChatId = lastChatId
  lastChatId = chatId

  if (chatId === null) {
    isModeLocked = false
    pendingPersistMode = null
    activeMode = draftMode
    drawer.setMode(activeMode, false)
    syncModePickerVisibility()
    syncActivePointer()
  } else if (prevChatId === null && pendingPersistMode !== null) {
    const locked = pendingPersistMode
    pendingPersistMode = null
    isModeLocked = true
    activeMode = locked
    modePicker.remove()
    drawer.setMode(locked, true)
    const title = (document.title || '新对话').replace(/\s*-\s*Gemini.*$/i, '').trim() || '新对话'
    safeSend({ type: 'LOCK_CHAT_MODE', chatId, mode: locked, title, url: location.href })
  }

  let pendingFolderId: string | null = null
  if (chatId === null) {
    try { pendingFolderId = sessionStorage.getItem(PENDING_FOLDER_KEY) || null } catch { pendingFolderId = null }
  }

  void (chrome.runtime.sendMessage({
    type: 'CHAT_SWITCHED',
    chatId,
    url: location.href,
    title: (document.title || '').replace(/\s*-\s*Gemini.*$/i, '').trim(),
    ...(chatId === null ? { pendingFolderId, hasPendingFork: Boolean(pendingFork) } : {}),
  }) as Promise<{ enableLearn?: boolean; lockedMode?: LearnMode; cwd?: string } | undefined>)
    .then((res) => {
      const r = res as { enableLearn?: boolean; inLearningFolder?: boolean; lockedMode?: LearnMode; cwd?: string } | undefined
      if (chatId === null && !hasPendingLearningContext()) {
        activeLearnState.enabled = false
        inLearningFolder = false
        modePicker.remove()
        drawer.setLearnEnabled(false)
      } else {
        if (typeof r?.inLearningFolder === 'boolean') {
          inLearningFolder = r.inLearningFolder
        } else if (chatId === null) {
          inLearningFolder = false
        }
        if (typeof r?.enableLearn === 'boolean') {
          activeLearnState.enabled = r.enableLearn
          drawer.setLearnEnabled(r.enableLearn)
        }
      }
      if (r?.cwd) activeLearnState.cwd = r.cwd
      if (chatId !== null && r?.lockedMode) {
        activeMode = r.lockedMode
        isModeLocked = true
        drawer.setMode(r.lockedMode, true)
      } else if (chatId !== null) {
        isModeLocked = true
        drawer.setMode(activeMode, true)
      }
      syncModePickerVisibility()
      syncActivePointer()
      syncQuizButton(inLearningFolder && activeLearnState.enabled && extractChatId(location.pathname) !== null, () => {
        submitMessage('考考我：请按「learn-quiz」Skill 的规则，围绕刚才学完的内容出 1 组诊断题（1～4 道，视知识点数量而定）。')
      })
    })
    .catch(() => {})
  foldersUi.mountAndSync()
  drawer.ensureMounted()
}

// Re-sync the fixed Deep/Sys pill every frame during the 160ms drawer slide so it never lags.
function trackModePickerDuringTransition(durationMs = 240): void {
  const start = performance.now()
  const step = (): void => {
    syncModePickerVisibility()
    if (performance.now() - start < durationMs) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

function toggleDrawerSynced(): void {
  drawer.toggle()
  trackModePickerDuringTransition()
}

let leftAltDown = false
let leftAltCombo = false

window.addEventListener('blur', () => {
  leftAltDown = false
  leftAltCombo = false
})

document.addEventListener('keyup', (e) => {
  if (e.code === 'AltLeft') {
    const shouldToggle = leftAltDown && !leftAltCombo
    leftAltDown = false
    leftAltCombo = false
    if (shouldToggle) {
      e.preventDefault()
      toggleDrawerSynced()
    }
  }
}, true)

// Passive listeners: NEVER call preventDefault() on Enter/Send — zero text injection.
document.addEventListener('keydown', (e) => {
  if (e.code === 'AltLeft' && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
    if (!e.repeat) {
      leftAltDown = true
      leftAltCombo = false
    }
    return
  }
  if (leftAltDown) leftAltCombo = true

  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === 'g') {
    e.preventDefault()
    e.stopPropagation()
    toggleDrawerSynced()
    return
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    const input = findInput()
    if (input && input.contains(e.target as Node)) {
      if (!isInjectingSend && shouldInjectFirstTurnPrefix() && tryInjectAndSend(input)) {
        e.preventDefault()
        e.stopImmediatePropagation()
        e.stopPropagation()
        return
      }
      if (!isInjectingSend) onUserSendTriggered()
    }
  }
}, true)

document.addEventListener('click', (e) => {
  const btn = findSendButton()
  if (btn && btn.contains(e.target as Node)) {
    if (!isInjectingSend && shouldInjectFirstTurnPrefix()) {
      const input = findInput()
      if (input && tryInjectAndSend(input)) {
        e.preventDefault()
        e.stopImmediatePropagation()
        e.stopPropagation()
        return
      }
    }
    if (!isInjectingSend) onUserSendTriggered()
  }
}, true)

function scheduleAfterTurnCheck(): void {
  if (isGenerating()) {
    if (stableTimer !== undefined) { clearTimeout(stableTimer); stableTimer = undefined }
    return
  }
  const turn = readLatestTurn()
  if (!turn || !turn.assistantReply || turn.assistantReply === lastObservedReply) return
  lastObservedReply = turn.assistantReply
  if (stableTimer !== undefined) clearTimeout(stableTimer)
  stableTimer = window.setTimeout(() => {
    if (isGenerating()) return
    const finalTurn = readLatestTurn()
    if (!finalTurn || !finalTurn.assistantReply) return
    const key = `${finalTurn.userInput.slice(0, 80)}::${finalTurn.assistantReply.slice(0, 120)}`
    if (key === lastReportedKey) return
    lastReportedKey = key
    const chatId = extractChatId(location.pathname) ?? undefined
    const chatTitle = (document.title || '').replace(/\s*-\s*Gemini.*$/i, '').trim() || undefined
    const forkedFrom = pendingForkedFrom ?? undefined
    pendingForkedFrom = null
    if (forkedFrom) savePendingFork(null, false)
    safeSend({
      type: 'AFTER_TURN',
      userInput: finalTurn.userInput,
      assistantReply: finalTurn.assistantReply,
      mode: activeMode,
      ...(chatId ? { chatId } : {}),
      ...(chatTitle ? { chatTitle } : {}),
      ...(forkedFrom ? { forkedFrom } : {}),
    })
  }, 1200)
}

let observerRaf = false
const observer = new MutationObserver((mutations) => {
  const hasExternal = mutations.some((m) => {
    if (m.target === document.documentElement && m.type === 'attributes') return false
    const el = m.target instanceof Element ? m.target : m.target.parentElement
    return !el || (!el.closest('#lh-mode-picker') && !el.closest('#lh-drawer-host') && !el.closest('#lh-folders-root') && !el.closest('#lh-fork-banner') && !el.closest('[data-lh-chem="1"]') && !el.closest('[data-lh-ask="1"]') && !el.closest('#lh-quiz-btn-wrap') && !el.closest('#lh-mcp-timeline') && !el.closest('[data-lh-hidden-inject="1"]') && !el.closest('.lh-hidden-inject-line'))
  })
  if (!hasExternal || observerRaf) return
  observerRaf = true
  requestAnimationFrame(() => {
    observerRaf = false
    const generating = isGenerating()
    if (!generating) {
      hideInjectedPrefixesInDom()
      upgradeAskCards((option) => { submitMessage(option) })
      upgradeChemCards()
      foldersUi.mountAndSync()
      drawer.ensureMounted()
      consumePendingJump()
    }
    syncQuizButton(inLearningFolder && activeLearnState.enabled && extractChatId(location.pathname) !== null, () => {
      submitMessage('考考我：请按「learn-quiz」Skill 的规则，围绕刚才学完的内容出 1 组诊断题（1～4 道，视知识点数量而定）。')
    })
    renderForkBanner()
    checkChatRouteChanged()
    scheduleAfterTurnCheck()
  })
})
observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true })

foldersUi.mountAndSync()
drawer.ensureMounted()
initMathCopy()
initMcpActivityTimeline()
hideInjectedPrefixesInDom()
checkChatRouteChanged()
setInterval(() => {
  hideInjectedPrefixesInDom()
  checkChatRouteChanged()
  consumePendingJump()
}, 800)
window.addEventListener('popstate', () => {
  checkChatRouteChanged()
  consumePendingJump()
})
window.addEventListener('lh-jump-evidence', consumePendingJump)
window.addEventListener('resize', syncModePickerVisibility)

void (chrome.runtime.sendMessage({ type: 'GET_SETTINGS' }) as Promise<{ cleanUi?: boolean; activeEnableLearn?: boolean; mode?: LearnMode; cwd?: string }>)
  .then((s) => {
    if (s?.cleanUi) setCleanUi(true)
    if (s?.cwd) activeLearnState.cwd = s.cwd
    if (s?.mode === 'sys' || s?.mode === 'deep') {
      draftMode = s.mode
      if (!isModeLocked) activeMode = s.mode
    }
    if (s?.activeEnableLearn === false) {
      activeLearnState.enabled = false
      drawer.setLearnEnabled(false)
    }
    drawer.setMode(activeMode, isModeLocked)
    syncModePickerVisibility()
    syncActivePointer()
  })
  .catch(() => {})

chrome.runtime.onMessage.addListener((raw, _sender, sendResponse) => {
  const msg = raw as BridgeMessage
  if (!msg || typeof msg !== 'object') return false
  if (msg.type === 'TOGGLE_DRAWER') {
    toggleDrawerSynced()
    sendResponse({ ok: true })
    return false
  }
  if (msg.type === 'LEARN_STATE_CHANGED') {
    activeLearnState.enabled = msg.enableLearn
    if (msg.cwd) {
      activeLearnState.cwd = msg.cwd
      if (msg.enableLearn && extractChatId(location.pathname) !== null) {
        inLearningFolder = true
      }
    }
    drawer.setLearnEnabled(msg.enableLearn)
    syncModePickerVisibility()
    syncActivePointer()
    sendResponse({ ok: true })
    return false
  }
  if (msg.type === 'SET_CLEAN_UI') {
    setCleanUi(msg.enabled)
    sendResponse({ ok: true })
    return false
  }
  if (msg.type === 'FOLDERS_UPDATED') {
    foldersUi.setStore(msg.store)
    const cid = extractChatId(location.pathname)
    if (cid) {
      const folder = msg.store.folders.find(f => f.chatIds.includes(cid))
      inLearningFolder = Boolean(folder && folder.enableLearn !== false)
    }
    sendResponse({ ok: true })
    return false
  }
  if (msg.type === 'ACTIVE_CWD_CHANGED') {
    activeLearnState.cwd = msg.cwd
    foldersUi.mountAndSync()
    syncActivePointer()
    sendResponse({ ok: true })
    return false
  }
  if (msg.type === 'FILL_INPUT') {
    sendResponse({ ok: fillPromptDirect(msg.text, msg.submit) })
    return false
  }
  return false
})
