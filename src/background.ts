import { DEFAULT_SETTINGS } from './types.ts'
import type { BridgeMessage, BridgeSettings } from './types.ts'
import { assignChatToFolder, findBoundCwdForChat, isLearnEnabledForChat, loadFolderStore, saveFolderStore, setChatLockedMode } from './folders.ts'

function clampDrawerWidth(val: unknown): number {
  const n = typeof val === 'number' && Number.isFinite(val) ? val : DEFAULT_SETTINGS.drawerWidth
  return Math.min(560, Math.max(280, Math.round(n)))
}

async function getSettings(): Promise<BridgeSettings> {
  const raw = await chrome.storage.local.get([...Object.keys(DEFAULT_SETTINGS), 'drawerModeMigratedV2'])
  let drawerMode: BridgeSettings['drawerMode'] = raw.drawerMode === 'overlay' ? 'overlay' : 'push'
  // One-time migration: switch previously saved 'overlay' installs to seamless 'push' mode.
  if (raw.drawerModeMigratedV2 !== true) {
    drawerMode = 'push'
    await chrome.storage.local.set({ drawerMode: 'push', drawerModeMigratedV2: true })
  }
  return {
    serverUrl: typeof raw.serverUrl === 'string' && raw.serverUrl.trim() ? raw.serverUrl.trim().replace(/\/+$/, '') : DEFAULT_SETTINGS.serverUrl,
    cwd: typeof raw.cwd === 'string' ? raw.cwd.trim() : DEFAULT_SETTINGS.cwd,
    mode: raw.mode === 'sys' ? 'sys' : 'deep',
    cleanUi: raw.cleanUi === true,
    drawerWidth: clampDrawerWidth(raw.drawerWidth),
    drawerMode,
    activeEnableLearn: raw.activeEnableLearn !== false,
  }
}

async function saveSettings(patch: Partial<BridgeSettings>): Promise<BridgeSettings> {
  const next = { ...(await getSettings()), ...patch }
  next.serverUrl = next.serverUrl.trim().replace(/\/+$/, '') || DEFAULT_SETTINGS.serverUrl
  next.drawerWidth = clampDrawerWidth(next.drawerWidth)
  next.drawerMode = next.drawerMode === 'overlay' ? 'overlay' : 'push'
  next.activeEnableLearn = next.activeEnableLearn !== false
  await chrome.storage.local.set(next)
  return next
}

async function proxyApi(
  path: string,
  method: 'GET' | 'POST' = 'GET',
  body?: Record<string, unknown>,
  timeoutMs = 2500,
): Promise<{ ok: boolean; status: number; data?: unknown; error?: string }> {
  const settings = await getSettings()
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, timeoutMs)
  try {
    const cleanPath = path.startsWith('/') ? path : `/${path}`
    const url = `${settings.serverUrl}${cleanPath}`
    const res = await fetch(url, {
      method,
      signal: controller.signal,
      headers: {
        accept: 'application/json',
        ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
      ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
    })
    let data: unknown = undefined
    try { data = await res.json() } catch { /* ignore empty body */ }
    return { ok: res.ok, status: res.status, data }
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : String(err) }
  } finally {
    clearTimeout(timer)
  }
}

function sendToTabSafe(tabId: number | undefined, msg: BridgeMessage): void {
  if (tabId === undefined) return
  void chrome.tabs.sendMessage(tabId, msg).catch(() => {})
}

function broadcastActiveCwd(cwd: string, chatId: string | null): void {
  void chrome.runtime.sendMessage({ type: 'ACTIVE_CWD_CHANGED', cwd, chatId }).catch(() => {})
  void chrome.tabs.query({ active: true, currentWindow: true }).then((tabs) => {
    for (const tab of tabs) sendToTabSafe(tab.id, { type: 'ACTIVE_CWD_CHANGED', cwd, chatId })
  }).catch(() => {})
}

function broadcastFolders(store: Awaited<ReturnType<typeof loadFolderStore>>): void {
  void chrome.runtime.sendMessage({ type: 'FOLDERS_UPDATED', store }).catch(() => {})
  void chrome.tabs.query({ active: true, currentWindow: true }).then((tabs) => {
    for (const tab of tabs) sendToTabSafe(tab.id, { type: 'FOLDERS_UPDATED', store })
  }).catch(() => {})
  // Best-effort sync to backend `<dsh-home>/folders.json` (never blocks offline usage).
  void proxyApi('/api/learn-memory/folders', 'POST', store as unknown as Record<string, unknown>, 1200).catch(() => {})
}

function broadcastLearnState(enableLearn: boolean, cwd?: string): void {
  const msg: BridgeMessage = { type: 'LEARN_STATE_CHANGED', enableLearn, ...(cwd !== undefined ? { cwd } : {}) }
  void chrome.runtime.sendMessage(msg).catch(() => {})
  void chrome.tabs.query({ active: true, currentWindow: true }).then((tabs) => {
    for (const tab of tabs) sendToTabSafe(tab.id, msg)
  }).catch(() => {})
}

// Clicking the extension icon toggles the in-page Shadow DOM drawer (no native Chrome sidePanel border).
chrome.action.onClicked.addListener((tab) => {
  if (tab.id !== undefined && tab.url?.includes('gemini.google.com')) {
    sendToTabSafe(tab.id, { type: 'TOGGLE_DRAWER' })
  }
})

chrome.runtime.onMessage.addListener((raw, sender, sendResponse) => {
  const msg = raw as BridgeMessage
  if (!msg || typeof msg !== 'object' || !('type' in msg)) return false

  void (async () => {
    switch (msg.type) {
      case 'GET_SETTINGS':
        sendResponse(await getSettings())
        return
      case 'SAVE_SETTINGS': {
        const next = await saveSettings(msg.patch)
        if (msg.patch.cleanUi !== undefined) {
          const tabId = sender.tab?.id ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id
          sendToTabSafe(tabId, { type: 'SET_CLEAN_UI', enabled: next.cleanUi })
        }
        sendResponse(next)
        return
      }
      case 'GET_FOLDERS':
        sendResponse(await loadFolderStore())
        return
      case 'SAVE_FOLDERS': {
        const saved = await saveFolderStore(msg.store)
        broadcastFolders(saved)
        sendResponse(saved)
        return
      }
      case 'ASSIGN_CHAT': {
        const cur = await loadFolderStore()
        const saved = await saveFolderStore(assignChatToFolder(cur, msg.chatId, msg.folderId, {
          title: msg.title,
          url: msg.url,
        }))
        const enableLearn = isLearnEnabledForChat(saved, msg.chatId)
        const boundCwd = findBoundCwdForChat(saved, msg.chatId)
        const patch: Partial<BridgeSettings> = { activeEnableLearn: enableLearn }
        if (boundCwd !== null) patch.cwd = boundCwd
        await saveSettings(patch)
        if (boundCwd !== null) broadcastActiveCwd(boundCwd, msg.chatId)
        broadcastLearnState(enableLearn, boundCwd ?? undefined)
        broadcastFolders(saved)
        sendResponse(saved)
        return
      }
      case 'FOLDER_NEW_CHAT': {
        const store = await loadFolderStore()
        const folder = store.folders.find(f => f.id === msg.folderId)
        if (!folder) { sendResponse({ ok: false }); return }
        const enableLearn = folder.enableLearn !== false
        const boundCwd = enableLearn && folder.boundCwd ? folder.boundCwd.trim() : undefined
        const patch: Partial<BridgeSettings> = { activeEnableLearn: enableLearn }
        if (boundCwd) patch.cwd = boundCwd
        await saveSettings(patch)
        if (boundCwd) broadcastActiveCwd(boundCwd, null)
        broadcastLearnState(enableLearn, boundCwd)
        sendResponse({ ok: true, enableLearn, ...(boundCwd ? { cwd: boundCwd } : {}) })
        return
      }
      case 'LOCK_CHAT_MODE': {
        const cur = await loadFolderStore()
        const saved = await saveFolderStore(setChatLockedMode(cur, msg.chatId, msg.mode, {
          title: msg.title,
          url: msg.url,
        }))
        broadcastFolders(saved)
        sendResponse({ ok: true, mode: msg.mode })
        return
      }
      case 'CHAT_SWITCHED': {
        const store = await loadFolderStore()
        const enableLearn = isLearnEnabledForChat(store, msg.chatId)
        const boundCwd = findBoundCwdForChat(store, msg.chatId)
        const lockedMode = msg.chatId ? store.chatIndex[msg.chatId]?.mode : undefined
        const curSettings = await getSettings()
        const patch: Partial<BridgeSettings> = {}
        let changed = false
        if (curSettings.activeEnableLearn !== enableLearn) {
          patch.activeEnableLearn = enableLearn
          changed = true
        }
        if (boundCwd !== null && curSettings.cwd !== boundCwd) {
          patch.cwd = boundCwd
          changed = true
        }
        if (changed) await saveSettings(patch)
        if (boundCwd !== null && curSettings.cwd !== boundCwd) {
          broadcastActiveCwd(boundCwd, msg.chatId)
        }
        broadcastLearnState(enableLearn, boundCwd ?? undefined)
        sendResponse({
          ok: true,
          enableLearn,
          ...(lockedMode ? { lockedMode } : {}),
          ...(boundCwd ? { cwd: boundCwd } : {}),
          switched: changed,
        })
        return
      }
      case 'API_REQUEST':
        sendResponse(await proxyApi(msg.path, msg.method ?? 'GET', msg.body))
        return
      case 'BEFORE_TURN': {
        const s = await getSettings()
        if (!s.activeEnableLearn || !s.cwd) {
          sendResponse({ ok: true, ctx: '', contextBlock: '', indexHash: '', skipped: true })
          return
        }
        const effectiveMode = msg.mode === 'sys' || msg.mode === 'deep' ? msg.mode : s.mode
        const res = await proxyApi('/api/learn-memory/before-turn', 'POST', {
          cwd: s.cwd,
          mode: effectiveMode,
          userInput: msg.userInput,
          ...(msg.chatId ? { chatId: msg.chatId } : {}),
          ...(msg.lastIndexHash ? { lastIndexHash: msg.lastIndexHash } : {}),
        }, 400)
        const data = (res.data ?? {}) as { ctx?: string; contextBlock?: string; indexHash?: string }
        const ctx = typeof data.ctx === 'string'
          ? data.ctx
          : (typeof data.contextBlock === 'string' ? data.contextBlock : '')
        sendResponse({
          ok: res.ok,
          ctx,
          contextBlock: ctx,
          indexHash: typeof data.indexHash === 'string' ? data.indexHash : '',
        })
        return
      }
      case 'SYNC_ACTIVE': {
        const s = await getSettings()
        const cwd = msg.cwd?.trim() || s.cwd
        const res = await proxyApi('/api/learn-memory/sync-active', 'POST', {
          enabled: msg.enabled,
          ...(cwd ? { cwd } : {}),
          ...(msg.chatId ? { chatId: msg.chatId } : {}),
          ...(msg.mode ? { mode: msg.mode } : {}),
          ...(msg.hasPendingFork ? { hasPendingFork: true } : {}),
        }, 400)
        sendResponse({ ok: res.ok, data: res.data })
        return
      }
      case 'CLEAR_PENDING_FORK': {
        const s = await getSettings()
        const cwd = msg.cwd?.trim() || s.cwd
        if (!cwd) { sendResponse({ ok: false }); return }
        const url = `/api/learn-memory/pending-fork?cwd=${encodeURIComponent(cwd)}`
        const controller = new AbortController()
        const timer = setTimeout(() => { controller.abort() }, 800)
        try {
          const r = await fetch(`${s.serverUrl}${url}`, { method: 'DELETE', signal: controller.signal })
          sendResponse({ ok: r.ok })
        } catch {
          sendResponse({ ok: false })
        } finally {
          clearTimeout(timer)
        }
        return
      }
      case 'LOOKUP': {
        const s = await getSettings()
        if (!s.cwd) { sendResponse({ ok: false, dataBlock: '', summary: '未配置项目' }); return }
        const res = await proxyApi('/api/learn-memory/lookup', 'POST', {
          cwd: s.cwd,
          ids: msg.ids,
          ...(msg.query ? { query: msg.query } : {}),
        }, 1500)
        const data = (res.data ?? {}) as { dataBlock?: string; summary?: string }
        sendResponse({
          ok: res.ok,
          dataBlock: typeof data.dataBlock === 'string' ? data.dataBlock : '',
          summary: typeof data.summary === 'string' ? data.summary : '',
        })
        return
      }
      case 'AFTER_TURN': {
        const s = await getSettings()
        if (!s.cwd) { sendResponse({ ok: false }); return }
        const effectiveMode = msg.mode === 'sys' || msg.mode === 'deep' ? msg.mode : s.mode
        // In non-learning folders, send `skipReflect: true` so backend never touches graph/skill_map/Obsidian.
        const res = await proxyApi('/api/learn-memory/reflect', 'POST', {
          cwd: s.cwd,
          mode: effectiveMode,
          userInput: msg.userInput,
          assistantReply: msg.assistantReply,
          ...(msg.chatId ? { chatId: msg.chatId } : {}),
          ...(msg.chatTitle ? { chatTitle: msg.chatTitle } : {}),
          ...(msg.forkedFrom ? { forkedFrom: msg.forkedFrom } : {}),
          ...(s.activeEnableLearn ? {} : { skipReflect: true }),
        }, 1500)
        sendResponse({ ok: res.ok, status: res.status })
        return
      }
      case 'FILL_INPUT': {
        const tabId = sender.tab?.id ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id
        if (tabId !== undefined) {
          sendResponse(await chrome.tabs.sendMessage(tabId, msg).catch(() => ({ ok: false })))
          return
        }
        sendResponse({ ok: false })
        return
      }
      case 'OPEN_NEW_CHAT_WITH_MEMORY': {
        const tab = await chrome.tabs.create({ url: 'https://gemini.google.com/app', active: true })
        if (tab.id !== undefined) {
          const targetId = tab.id
          const listener = (id: number, info: { status?: string }): void => {
            if (id !== targetId || info.status !== 'complete') return
            chrome.tabs.onUpdated.removeListener(listener)
            setTimeout(() => {
              void chrome.tabs.sendMessage(targetId, { type: 'FILL_INPUT', text: msg.text, submit: false }).catch(() => {})
            }, 900)
          }
          chrome.tabs.onUpdated.addListener(listener)
        }
        sendResponse({ ok: true })
        return
      }
      default:
        sendResponse({ ok: false })
    }
  })()
  return true
})
