/**
 * Idempotent left-sidebar conversation folders injector for gemini.google.com.
 * Features:
 * - Folder-level `enableLearn` toggle (plain conversation vs learning project)
 * - Direct `+` new-chat button per folder with delayed `/app -> /app/<id>` binding
 * - Strict anti-misbind guard (never hijacks existing history clicks)
 */
import { extractChatId } from './adapter.ts'
import { createFolderId, findFolderOfChat } from './folders.ts'
import type { ChatFolder, FolderStore } from './folders.ts'

const STYLE_ID = 'lh-folders-style'
const ROOT_ID = 'lh-folders-root'
const POPUP_ID = 'lh-folder-popup'
const PENDING_KEY = 'lh_pending_new_chat_folder'
const KNOWN_CHATS_KEY = 'lh_known_chats_snapshot'
const MIN_SIDEBAR_WIDTH = 200

const FOLDER_CSS = `
#${ROOT_ID} {
  display: block; width: calc(100% - 16px); max-width: calc(100% - 16px); min-width: 0; overflow: hidden;
  margin: 6px 8px 8px; padding: 6px 6px 4px;
  border: 1px solid rgba(255,255,255,0.08); border-radius: 10px;
  background: rgba(255,255,255,0.03); color: #e3e3e3;
  font: 12px/1.4 "Google Sans", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
  box-sizing: border-box;
}
#${ROOT_ID}.lh-hidden { display: none !important; }
.lh-f-head {
  display: flex; align-items: center; justify-content: space-between; gap: 4px;
  padding: 0 2px 4px; color: #9aa0a6; font-size: 11px; font-weight: 500;
}
.lh-f-head-actions { display: inline-flex; gap: 2px; }
.lh-f-icon {
  border: 0; background: transparent; color: #9aa0a6; cursor: pointer;
  border-radius: 5px; padding: 2px 5px; font: inherit; font-size: 11px; line-height: 1.2;
}
.lh-f-icon:hover { background: rgba(255,255,255,0.08); color: #f8fafc; }
.lh-f-pending {
  display: flex; align-items: center; justify-content: space-between; gap: 4px;
  margin: 0 0 5px; padding: 4px 7px; border-radius: 6px;
  background: rgba(96,165,250,0.14); border: 1px solid rgba(96,165,250,0.3);
  color: #bfdbfe; font-size: 11px;
}
.lh-f-quick {
  width: 100%; margin: 0 0 5px; padding: 4px 8px; text-align: left;
  border: 1px dashed rgba(255,255,255,0.14); border-radius: 7px;
  background: transparent; color: #c4c7c5; font: inherit; font-size: 11px; cursor: pointer;
}
.lh-f-quick:hover { background: rgba(255,255,255,0.06); color: #f8fafc; }
.lh-f-item { margin-bottom: 3px; }
.lh-f-row {
  display: flex; align-items: center; gap: 4px; padding: 4px 5px;
  border-radius: 6px; cursor: pointer; user-select: none;
}
.lh-f-row:hover { background: rgba(255,255,255,0.06); }
.lh-f-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; background: #60a5fa; }
.lh-f-dot-plain { background: #6b7280 !important; opacity: 0.72; }
.lh-f-name { flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.lh-f-badge { font-size: 10px; color: #8ab4f8; opacity: 0.85; flex: none; }
.lh-f-count { font-size: 10px; color: #8e918f; flex: none; }
.lh-f-row-ops { display: none; gap: 1px; flex: none; }
.lh-f-row:hover .lh-f-row-ops { display: inline-flex; }
.lh-f-chats { padding: 1px 0 3px 14px; display: flex; flex-direction: column; gap: 1px; }
.lh-f-chat {
  display: flex; align-items: center; justify-content: space-between; gap: 4px;
  width: 100%; height: 26px; line-height: 26px; padding: 0 6px; box-sizing: border-box;
  border-radius: 6px; color: #c4c7c5; text-decoration: none; font-size: 11.5px; cursor: pointer;
  overflow: hidden; white-space: nowrap;
}
.lh-f-chat:hover { background: rgba(255,255,255,0.06); color: #f8fafc; }
.lh-f-chat.lh-active { background: rgba(96,165,250,0.18); color: #f8fafc; }
.lh-f-chat-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lh-f-chat-rm {
  display: none; border: 0; background: transparent; color: #9aa0a6;
  cursor: pointer; border-radius: 4px; padding: 0 4px; height: 20px; line-height: 20px;
  font-size: 12px; flex: none;
}
.lh-f-chat:hover .lh-f-chat-rm { display: inline-flex; align-items: center; justify-content: center; }
.lh-f-chat-rm:hover { background: rgba(248,113,113,0.22); color: #fca5a5; }
.lh-f-more {
  width: 100%; height: 24px; line-height: 24px; padding: 0 6px; box-sizing: border-box;
  border: 0; border-radius: 6px; background: transparent; color: #8ab4f8;
  font: inherit; font-size: 11px; text-align: left; cursor: pointer;
}
.lh-f-more:hover { background: rgba(255,255,255,0.05); }
a[href*="/app/"][data-lh-hist="1"] { position: relative !important; }
.lh-f-assign-btn {
  display: none; position: absolute; right: 34px; top: 50%; transform: translateY(-50%);
  z-index: 5; border: 1px solid rgba(255,255,255,0.12); background: #2b2d30; color: #e3e3e3;
  border-radius: 6px; padding: 2px 6px; font-size: 10.5px; line-height: 1.3;
  cursor: pointer; white-space: nowrap; box-shadow: -6px 0 10px rgba(30,31,32,0.85);
}
.lh-f-assign-btn:hover { background: rgba(96,165,250,0.32); border-color: rgba(96,165,250,0.5); color: #fff; }
a[href*="/app/"]:hover .lh-f-assign-btn, [data-lh-hist="1"]:hover .lh-f-assign-btn { display: inline-block; }
.lh-hist-hidden { display: none !important; }
#${POPUP_ID} {
  position: fixed; z-index: 2147483642; min-width: 200px; max-width: 260px;
  padding: 8px; border: 1px solid rgba(255,255,255,0.14); border-radius: 10px;
  background: #1a1c22; color: #e6e8eb; box-shadow: 0 10px 28px rgba(0,0,0,0.52);
  font: 12px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
}
.lh-p-item {
  width: 100%; display: flex; align-items: center; justify-content: space-between;
  padding: 5px 8px; border: 0; border-radius: 6px; background: transparent;
  color: #e6e8eb; cursor: pointer; text-align: left; font: inherit;
}
.lh-p-item:hover { background: rgba(255,255,255,0.08); }
.lh-p-sep { height: 1px; background: rgba(255,255,255,0.08); margin: 4px 0; }
.lh-p-input {
  width: 100%; box-sizing: border-box; margin: 4px 0 6px; padding: 5px 7px;
  border: 1px solid rgba(255,255,255,0.14); border-radius: 6px;
  background: #0f1115; color: #e6e8eb; font: inherit; font-size: 11px; outline: none;
}
.lh-p-check { display: flex; align-items: center; gap: 6px; margin: 2px 0 6px; font-size: 11.5px; color: #cbd5e1; cursor: pointer; }
.lh-p-actions { display: flex; justify-content: flex-end; gap: 4px; margin-top: 4px; }
.lh-p-btn {
  padding: 4px 9px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.14);
  background: rgba(255,255,255,0.06); color: #e6e8eb; font: inherit; font-size: 11px; cursor: pointer;
}
.lh-p-btn-primary { background: rgba(59,130,246,0.34); border-color: rgba(96,165,250,0.55); color: #fff; }
`

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = FOLDER_CSS
  document.documentElement.appendChild(style)
}

export function findSidebarMountPoint(): { container: HTMLElement; before: Element | null } | null {
  const firstChatLink = document.querySelector<HTMLAnchorElement>('nav a[href*="/app/"], aside a[href*="/app/"], bard-sidenav a[href*="/app/"], side-navigation-content a[href*="/app/"]')
  const listAnchor = firstChatLink?.closest('ul, [role="list"], .conversations-container, conversations-list')
    ?? document.querySelector<HTMLElement>('.conversations-container, conversations-list')
    ?? firstChatLink?.parentElement?.parentElement
    ?? null
  // Wait until the real conversation list exists so we never flash beside the outer horizontal flex row.
  if (!listAnchor || !listAnchor.parentElement) return null
  return { container: listAnchor.parentElement, before: listAnchor }
}

function isSidebarCollapsed(el: HTMLElement): boolean {
  const host = (el.closest('bard-sidenav, nav, aside, [role="navigation"]') as HTMLElement | null) ?? el
  const rect = host.getBoundingClientRect()
  return rect.width > 0 && rect.width < MIN_SIDEBAR_WIDTH
}

function triggerNativeNewChat(): void {
  const btn = document.querySelector<HTMLElement>(
    'button[aria-label*="New chat" i], button[aria-label*="新对话"], button[aria-label*="发起新对话"], a[href="/app"], a[href$="/app"]',
  )
  if (btn && !btn.closest(`#${ROOT_ID}`)) { btn.click(); return }
  window.location.href = 'https://gemini.google.com/app'
}

function navigateToChat(url: string): void {
  const id = extractChatId(url)
  if (id) {
    const existing = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/app/"]'))
      .find(a => !a.closest(`#${ROOT_ID}`) && extractChatId(a.getAttribute('href') ?? '') === id)
    if (existing) { existing.click(); return }
  }
  window.location.href = url
}

function closePopup(): void {
  document.getElementById(POPUP_ID)?.remove()
}

function collectVisibleHistoryIds(): string[] {
  const ids = new Set<string>()
  const links = document.querySelectorAll<HTMLAnchorElement>('nav a[href*="/app/"], aside a[href*="/app/"], bard-sidenav a[href*="/app/"], side-navigation-content a[href*="/app/"]')
  for (const a of links) {
    if (a.closest(`#${ROOT_ID}`)) continue
    const id = extractChatId(a.getAttribute('href') ?? '')
    if (id) ids.add(id)
  }
  return [...ids]
}

function readPendingFolderId(): string | null {
  try { return sessionStorage.getItem(PENDING_KEY) || null } catch { return null }
}

function writePendingFolderId(folderId: string | null): void {
  try {
    if (folderId) {
      sessionStorage.setItem(PENDING_KEY, folderId)
      sessionStorage.setItem(KNOWN_CHATS_KEY, JSON.stringify(collectVisibleHistoryIds()))
    } else {
      sessionStorage.removeItem(PENDING_KEY)
      sessionStorage.removeItem(KNOWN_CHATS_KEY)
    }
  } catch { /* ignore storage errors */ }
}

function readKnownChatsSnapshot(): Set<string> {
  try {
    const raw = JSON.parse(sessionStorage.getItem(KNOWN_CHATS_KEY) ?? '[]') as unknown
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [])
  } catch { return new Set() }
}

export interface SidebarFolderController {
  mountAndSync(): void
  setStore(next: FolderStore): void
  handleRouteChange(chatId: string | null): void
}

export function createSidebarFolders(callbacks: {
  loadStore: () => Promise<FolderStore>
  saveStore: (next: FolderStore) => Promise<FolderStore>
  assignChat: (chatId: string, folderId: string | null, meta?: { title?: string; url?: string }) => Promise<FolderStore>
  onStartNewChatInFolder: (folderId: string) => void
}): SidebarFolderController {
  let store: FolderStore = { folders: [], chatIndex: {} }
  let initialized = false
  let resizeObserver: ResizeObserver | null = null
  let observedHost: HTMLElement | null = null
  let sawBlankAppPage = extractChatId(location.pathname) === null
  let pendingFolderId: string | null = readPendingFolderId()
  const expandedFolders = new Set<string>()
  const MAX_VISIBLE_CHATS = 6

  const clearPending = (): void => {
    pendingFolderId = null
    writePendingFolderId(null)
    render()
  }

  // Anti-misbind guard: clicking an existing history chat immediately cancels any pending new-chat binding.
  document.addEventListener('click', (e) => {
    if (!pendingFolderId) return
    const target = e.target as HTMLElement | null
    const link = target?.closest('a[href*="/app/"]') as HTMLAnchorElement | null
    if (link && !link.closest(`#${ROOT_ID}`) && extractChatId(link.getAttribute('href') ?? '')) {
      clearPending()
    }
  }, true)

  const mountPopup = (anchor: HTMLElement): HTMLElement => {
    closePopup()
    const popup = document.createElement('div')
    popup.id = POPUP_ID
    const rect = anchor.getBoundingClientRect()
    popup.style.left = `${Math.min(window.innerWidth - 268, Math.max(8, rect.left))}px`
    popup.style.top = `${Math.min(window.innerHeight - 260, rect.bottom + 4)}px`
    const stopKey = (e: KeyboardEvent): void => { e.stopPropagation() }
    popup.addEventListener('keydown', stopKey)
    popup.addEventListener('keyup', stopKey)
    popup.addEventListener('keypress', stopKey)
    document.body.appendChild(popup)
    setTimeout(() => {
      const onDocClick = (e: MouseEvent): void => {
        if (!popup.contains(e.target as Node)) {
          closePopup()
          document.removeEventListener('click', onDocClick, true)
        }
      }
      document.addEventListener('click', onDocClick, true)
    }, 0)
    return popup
  }

  const openFolderEditor = (anchor: HTMLElement, existing?: ChatFolder, autoAssignChat?: { id: string; title: string; url: string }): void => {
    const popup = mountPopup(anchor)
    const nameInput = document.createElement('input')
    nameInput.className = 'lh-p-input'
    nameInput.placeholder = '分类名称（如：微积分 / 日常闲聊）'
    nameInput.value = existing?.name ?? ''

    const learnLabel = document.createElement('label')
    learnLabel.className = 'lh-p-check'
    const learnCheck = document.createElement('input')
    learnCheck.type = 'checkbox'
    learnCheck.checked = existing ? existing.enableLearn !== false : true
    const learnText = document.createElement('span')
    learnText.textContent = '启用学习节点与图谱'
    learnLabel.append(learnCheck, learnText)

    const cwdInput = document.createElement('input')
    cwdInput.className = 'lh-p-input'
    cwdInput.placeholder = '可选：绑定本地学习项目路径 cwd'
    cwdInput.value = existing?.boundCwd ?? ''
    const syncCwdVis = (): void => {
      cwdInput.style.display = learnCheck.checked ? 'block' : 'none'
    }
    learnCheck.onchange = syncCwdVis
    syncCwdVis()

    const actions = document.createElement('div')
    actions.className = 'lh-p-actions'
    const cancelBtn = document.createElement('button')
    cancelBtn.type = 'button'; cancelBtn.className = 'lh-p-btn'; cancelBtn.textContent = '取消'
    cancelBtn.onclick = closePopup
    const saveBtn = document.createElement('button')
    saveBtn.type = 'button'; saveBtn.className = 'lh-p-btn lh-p-btn-primary'; saveBtn.textContent = '保存'
    saveBtn.onclick = () => {
      const name = nameInput.value.trim()
      if (!name) return
      const enableLearn = learnCheck.checked
      const boundCwd = enableLearn ? cwdInput.value.trim() : ''
      let nextStore: FolderStore
      if (existing) {
        nextStore = {
          ...store,
          folders: store.folders.map(f => f.id === existing.id
            ? { ...f, name, enableLearn, ...(boundCwd ? { boundCwd } : { boundCwd: undefined }) }
            : f),
        }
      } else {
        const created: ChatFolder = {
          id: createFolderId(),
          name,
          collapsed: false,
          enableLearn,
          ...(boundCwd ? { boundCwd } : {}),
          chatIds: autoAssignChat ? [autoAssignChat.id] : [],
        }
        nextStore = {
          ...store,
          folders: [...store.folders, created],
          chatIndex: autoAssignChat
            ? { ...store.chatIndex, [autoAssignChat.id]: { title: autoAssignChat.title, url: autoAssignChat.url, updatedAt: Date.now() } }
            : store.chatIndex,
        }
      }
      closePopup()
      void callbacks.saveStore(nextStore).then((saved) => { store = saved; render(); decorateNativeHistoryItems() })
    }
    actions.append(cancelBtn, saveBtn)
    popup.append(nameInput, learnLabel, cwdInput, actions)
    nameInput.focus()
  }

  const openAssignPopup = (anchor: HTMLElement, chatId: string, title: string, url: string): void => {
    const popup = mountPopup(anchor)
    const currentFolder = findFolderOfChat(store, chatId)
    for (const folder of store.folders) {
      const btn = document.createElement('button')
      btn.type = 'button'; btn.className = 'lh-p-item'
      const tag = folder.enableLearn === false ? '普通 · ' : ''
      btn.innerHTML = `<span>${tag}${folder.name}</span><span>${currentFolder?.id === folder.id ? '✓' : ''}</span>`
      btn.onclick = () => {
        closePopup()
        void callbacks.assignChat(chatId, folder.id, { title, url }).then((next) => {
          store = next; render(); decorateNativeHistoryItems()
        })
      }
      popup.appendChild(btn)
    }
    if (store.folders.length > 0) {
      const sep = document.createElement('div'); sep.className = 'lh-p-sep'; popup.appendChild(sep)
    }
    const createBtn = document.createElement('button')
    createBtn.type = 'button'; createBtn.className = 'lh-p-item'; createBtn.textContent = '＋ 新建分类并归入'
    createBtn.onclick = () => { openFolderEditor(anchor, undefined, { id: chatId, title, url }) }
    popup.appendChild(createBtn)

    if (currentFolder) {
      const rmBtn = document.createElement('button')
      rmBtn.type = 'button'; rmBtn.className = 'lh-p-item'; rmBtn.style.color = '#f87171'; rmBtn.textContent = '从当前分类移出'
      rmBtn.onclick = () => {
        closePopup()
        void callbacks.assignChat(chatId, null, { title, url }).then((next) => {
          store = next; render(); decorateNativeHistoryItems()
        })
      }
      popup.appendChild(rmBtn)
    }
  }

  const decorateNativeHistoryItems = (): void => {
    const categorizedIds = new Set<string>()
    if (store.hideCategorized) {
      for (const f of store.folders) {
        for (const id of f.chatIds) categorizedIds.add(id)
      }
    }
    const links = document.querySelectorAll<HTMLAnchorElement>('nav a[href*="/app/"], aside a[href*="/app/"], bard-sidenav a[href*="/app/"], side-navigation-content a[href*="/app/"]')
    for (const link of links) {
      if (link.closest(`#${ROOT_ID}`)) continue
      const chatId = extractChatId(link.getAttribute('href') ?? '')
      if (!chatId) continue
      const rowWrapper = (link.closest('li, [role="listitem"], .conversation-items-container') as HTMLElement | null) ?? link
      rowWrapper.classList.toggle('lh-hist-hidden', store.hideCategorized === true && categorizedIds.has(chatId))
      if (link.dataset.lhHist === '1') continue
      link.dataset.lhHist = '1'
      const btn = document.createElement('button')
      btn.type = 'button'; btn.className = 'lh-f-assign-btn'; btn.title = '归入学习分类'; btn.textContent = '归类'
      btn.onclick = (e) => {
        e.preventDefault(); e.stopPropagation()
        const rawTitle = (link.innerText || link.textContent || '').replace(/归类\s*$/, '').trim() || '未命名对话'
        const absUrl = new URL(link.getAttribute('href') ?? `/app/${chatId}`, location.origin).href
        openAssignPopup(btn, chatId, rawTitle, absUrl)
      }
      link.appendChild(btn)
    }
  }

  const render = (): void => {
    const root = document.getElementById(ROOT_ID)
    if (!root) return
    const activeChatId = extractChatId(location.pathname)
    root.innerHTML = ''

    const head = document.createElement('div'); head.className = 'lh-f-head'
    const label = document.createElement('span'); label.textContent = '学习分类'
    const actions = document.createElement('span'); actions.className = 'lh-f-head-actions'
    const hideBtn = document.createElement('button')
    hideBtn.type = 'button'; hideBtn.className = 'lh-f-icon'
    const hideOn = store.hideCategorized === true
    hideBtn.title = hideOn ? '当前已隐藏下方列表中的已归类对话（点击显示）' : '隐藏下方原生列表中已归类的对话'
    hideBtn.textContent = hideOn ? '显全部' : '隐已归'
    if (hideOn) hideBtn.style.color = '#8ab4f8'
    hideBtn.onclick = () => {
      void callbacks.saveStore({ ...store, hideCategorized: !hideOn }).then((saved) => {
        store = saved; render(); decorateNativeHistoryItems()
      })
    }
    const addBtn = document.createElement('button')
    addBtn.type = 'button'; addBtn.className = 'lh-f-icon'; addBtn.title = '新建分类'; addBtn.textContent = '＋'
    addBtn.onclick = () => { openFolderEditor(addBtn) }
    actions.append(hideBtn, addBtn); head.append(label, actions); root.appendChild(head)

    if (pendingFolderId) {
      const targetFolder = store.folders.find(f => f.id === pendingFolderId)
      if (targetFolder) {
        const banner = document.createElement('div'); banner.className = 'lh-f-pending'
        const text = document.createElement('span')
        text.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'
        text.textContent = `新建对话将归入：${targetFolder.name}`
        const cancel = document.createElement('button')
        cancel.type = 'button'; cancel.className = 'lh-f-icon'; cancel.style.color = '#93c5fd'; cancel.textContent = '取消'
        cancel.onclick = clearPending
        banner.append(text, cancel)
        root.appendChild(banner)
      }
    }

    if (activeChatId) {
      const quick = document.createElement('button')
      quick.type = 'button'; quick.className = 'lh-f-quick'
      const curFolder = findFolderOfChat(store, activeChatId)
      quick.textContent = curFolder ? `已归入：${curFolder.name}（切换…）` : '将当前对话归入…'
      quick.onclick = () => {
        const title = (document.title || '当前对话').replace(/\s*-\s*Gemini.*$/i, '').trim() || '当前对话'
        openAssignPopup(quick, activeChatId, title, location.href)
      }
      root.appendChild(quick)
    }

    for (const folder of store.folders) {
      const isPlain = folder.enableLearn === false
      const wrap = document.createElement('div'); wrap.className = 'lh-f-item'
      const row = document.createElement('div'); row.className = 'lh-f-row'
      const arrow = document.createElement('span')
      arrow.style.cssText = 'font-size:10px;color:#8e918f;width:10px;flex:none;'
      arrow.textContent = folder.collapsed ? '▸' : '▾'
      const dot = document.createElement('span')
      dot.className = `lh-f-dot${isPlain ? ' lh-f-dot-plain' : ''}`
      if (!isPlain && folder.color) dot.style.background = folder.color
      const name = document.createElement('span'); name.className = 'lh-f-name'; name.textContent = folder.name
      const badge = document.createElement('span'); badge.className = 'lh-f-badge'
      if (!isPlain && folder.boundCwd) { badge.textContent = '已绑'; badge.title = `绑定项目：${folder.boundCwd}` }
      const count = document.createElement('span'); count.className = 'lh-f-count'; count.textContent = String(folder.chatIds.length)

      const ops = document.createElement('span'); ops.className = 'lh-f-row-ops'
      const newBtn = document.createElement('button')
      newBtn.type = 'button'; newBtn.className = 'lh-f-icon'; newBtn.title = '在此分类下新建对话'; newBtn.textContent = '+'
      newBtn.onclick = (e) => {
        e.stopPropagation()
        pendingFolderId = folder.id
        sawBlankAppPage = true
        writePendingFolderId(folder.id)
        callbacks.onStartNewChatInFolder(folder.id)
        render()
        triggerNativeNewChat()
      }
      const editBtn = document.createElement('button')
      editBtn.type = 'button'; editBtn.className = 'lh-f-icon'; editBtn.title = '编辑分类'; editBtn.textContent = '✎'
      editBtn.onclick = (e) => { e.stopPropagation(); openFolderEditor(editBtn, folder) }
      const delBtn = document.createElement('button')
      delBtn.type = 'button'; delBtn.className = 'lh-f-icon'; delBtn.title = '删除分类'; delBtn.textContent = '×'
      delBtn.onclick = (e) => {
        e.stopPropagation()
        if (!window.confirm(`删除分类「${folder.name}」？（不会删除原生对话）`)) return
        if (pendingFolderId === folder.id) clearPending()
        void callbacks.saveStore({ ...store, folders: store.folders.filter(f => f.id !== folder.id) }).then((saved) => { store = saved; render() })
      }
      ops.append(newBtn, editBtn, delBtn)
      row.append(arrow, dot, name, ...(!isPlain && folder.boundCwd ? [badge] : []), count, ops)
      row.onclick = () => {
        const folders = store.folders.map(f => f.id === folder.id ? { ...f, collapsed: !f.collapsed } : f)
        void callbacks.saveStore({ ...store, folders }).then((saved) => { store = saved; render() })
      }
      wrap.appendChild(row)

      if (!folder.collapsed && folder.chatIds.length > 0) {
        const list = document.createElement('div'); list.className = 'lh-f-chats'
        // Sort newest first (oldest last) by chatIndex updatedAt timestamp.
        const sortedIds = [...folder.chatIds].sort(
          (a, b) => (store.chatIndex[b]?.updatedAt ?? 0) - (store.chatIndex[a]?.updatedAt ?? 0),
        )
        const showAll = expandedFolders.has(folder.id)
        const visibleIds = showAll ? sortedIds : sortedIds.slice(0, MAX_VISIBLE_CHATS)
        for (const cid of visibleIds) {
          const meta = store.chatIndex[cid]
          const item = document.createElement('div')
          item.className = `lh-f-chat${cid === activeChatId ? ' lh-active' : ''}`
          const t = document.createElement('span'); t.className = 'lh-f-chat-title'; t.textContent = meta?.title ?? cid
          item.title = meta?.title ?? cid
          item.onclick = () => { navigateToChat(meta?.url ?? `https://gemini.google.com/app/${cid}`) }
          const rm = document.createElement('button')
          rm.type = 'button'; rm.className = 'lh-f-chat-rm'; rm.title = '从当前分类移除'; rm.textContent = '×'
          rm.onclick = (e) => {
            e.stopPropagation()
            void callbacks.assignChat(cid, null, { title: meta?.title, url: meta?.url }).then((next) => {
              store = next; render(); decorateNativeHistoryItems()
            })
          }
          item.append(t, rm)
          list.appendChild(item)
        }
        const hiddenCount = sortedIds.length - MAX_VISIBLE_CHATS
        if (hiddenCount > 0) {
          const moreBtn = document.createElement('button')
          moreBtn.type = 'button'; moreBtn.className = 'lh-f-more'
          moreBtn.textContent = showAll ? '收起' : `展开其余 ${hiddenCount} 条`
          moreBtn.onclick = () => {
            if (showAll) expandedFolders.delete(folder.id)
            else expandedFolders.add(folder.id)
            render()
          }
          list.appendChild(moreBtn)
        }
        wrap.appendChild(list)
      }
      root.appendChild(wrap)
    }
  }

  return {
    setStore(next: FolderStore) {
      store = next
      render()
      decorateNativeHistoryItems()
    },
    handleRouteChange(chatId: string | null) {
      if (chatId === null) {
        sawBlankAppPage = true
        return
      }
      if (!pendingFolderId) {
        sawBlankAppPage = false
        return
      }
      const known = readKnownChatsSnapshot()
      const alreadyIndexed = Boolean(store.chatIndex[chatId]) || findFolderOfChat(store, chatId) !== null
      if (!sawBlankAppPage || known.has(chatId) || alreadyIndexed) {
        clearPending()
        sawBlankAppPage = false
        return
      }
      // Valid first-turn creation: `/app` (blank) -> `/app/<newChatId>` (brand new id).
      const targetFolderId = pendingFolderId
      sawBlankAppPage = false
      clearPending()
      const title = (document.title || '新对话').replace(/\s*-\s*Gemini.*$/i, '').trim() || '新对话'
      void callbacks.assignChat(chatId, targetFolderId, { title, url: location.href }).then((saved) => {
        store = saved; render(); decorateNativeHistoryItems()
      })
    },
    mountAndSync() {
      ensureStyle()
      if (!initialized) {
        initialized = true
        void callbacks.loadStore().then((loaded) => { store = loaded; render(); decorateNativeHistoryItems() }).catch(() => {})
      }
      const mount = findSidebarMountPoint()
      if (!mount) return
      let root = document.getElementById(ROOT_ID)
      if (!root) {
        root = document.createElement('div')
        root.id = ROOT_ID
        root.setAttribute('data-lh-folders', '1')
        mount.container.insertBefore(root, mount.before)
        render()
      } else if (!mount.container.contains(root)) {
        mount.container.insertBefore(root, mount.before)
      }
      const syncCollapsed = (): void => {
        const el = document.getElementById(ROOT_ID)
        if (!el) return
        el.classList.toggle('lh-hidden', isSidebarCollapsed(mount.container))
      }
      const host = (mount.container.closest('bard-sidenav, nav, aside, [role="navigation"]') as HTMLElement | null) ?? mount.container
      if (observedHost !== host) {
        resizeObserver?.disconnect()
        observedHost = host
        resizeObserver = new ResizeObserver(() => { syncCollapsed() })
        resizeObserver.observe(host)
      }
      syncCollapsed()
      decorateNativeHistoryItems()
    },
  }
}
