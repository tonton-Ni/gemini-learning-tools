/** Persistent conversation folder store for Gemini Learn Bridge (`lh-` namespace). */

export interface ChatFolder {
  id: string
  name: string
  color?: string
  collapsed?: boolean
  /** Defaults to `true` for compatibility. When `false`, plain conversation without learning graph/inject. */
  enableLearn?: boolean
  boundCwd?: string
  chatIds: string[]
}

export interface ChatIndexEntry {
  title: string
  url: string
  updatedAt: number
  /** Permanently locked learning mode for this conversation once the first turn is sent. */
  mode?: 'deep' | 'sys'
}

export interface FolderStore {
  folders: ChatFolder[]
  chatIndex: Record<string, ChatIndexEntry>
  /** Hide chats already assigned to any folder from Gemini's native history list below. */
  hideCategorized?: boolean
}

export const FOLDER_STORAGE_KEY = 'lh_folder_store'

export const EMPTY_FOLDER_STORE: FolderStore = {
  folders: [],
  chatIndex: {},
  hideCategorized: false,
}

export function createFolderId(): string {
  return `f_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
}

export function normalizeFolderStore(raw: unknown): FolderStore {
  if (!raw || typeof raw !== 'object') return { folders: [], chatIndex: {} }
  const obj = raw as Partial<FolderStore>
  const folders: ChatFolder[] = Array.isArray(obj.folders)
    ? obj.folders
      .filter((f): f is ChatFolder => Boolean(f && typeof f === 'object' && typeof f.id === 'string' && typeof f.name === 'string'))
      .map(f => ({
        id: f.id.trim(),
        name: f.name.trim() || '未命名分类',
        ...(typeof f.color === 'string' && f.color.trim() ? { color: f.color.trim() } : {}),
        collapsed: f.collapsed === true,
        enableLearn: f.enableLearn !== false,
        ...(typeof f.boundCwd === 'string' && f.boundCwd.trim() ? { boundCwd: f.boundCwd.trim() } : {}),
        chatIds: Array.isArray(f.chatIds)
          ? [...new Set(f.chatIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))]
          : [],
      }))
    : []

  const chatIndex: Record<string, ChatIndexEntry> = {}
  if (obj.chatIndex && typeof obj.chatIndex === 'object' && !Array.isArray(obj.chatIndex)) {
    for (const [id, entry] of Object.entries(obj.chatIndex)) {
      if (!entry || typeof entry !== 'object') continue
      const e = entry as Partial<ChatIndexEntry>
      if (typeof e.url === 'string' && e.url.trim()) {
        chatIndex[id] = {
          title: typeof e.title === 'string' && e.title.trim() ? e.title.trim() : id,
          url: e.url.trim(),
          updatedAt: typeof e.updatedAt === 'number' && Number.isFinite(e.updatedAt) ? e.updatedAt : Date.now(),
          ...(e.mode === 'deep' || e.mode === 'sys' ? { mode: e.mode } : {}),
        }
      }
    }
  }
  return { folders, chatIndex, hideCategorized: obj.hideCategorized === true }
}

/** Find the first `boundCwd` associated with the folder containing `chatId` (only when `enableLearn !== false`). */
export function findBoundCwdForChat(store: FolderStore, chatId: string | null): string | null {
  if (!chatId) return null
  for (const folder of store.folders) {
    if (folder.chatIds.includes(chatId) && folder.enableLearn !== false && folder.boundCwd && folder.boundCwd.trim().length > 0) {
      return folder.boundCwd.trim()
    }
  }
  return null
}

/** Whether learning nodes/injection are enabled for `chatId` (uncategorized defaults to `true`). */
export function isLearnEnabledForChat(store: FolderStore, chatId: string | null): boolean {
  if (!chatId) return true
  const folder = findFolderOfChat(store, chatId)
  return folder ? folder.enableLearn !== false : true
}

/** Move `chatId` into `folderId` (or remove from all folders when `folderId` is `null`). */
export function assignChatToFolder(
  store: FolderStore,
  chatId: string,
  folderId: string | null,
  meta?: { title?: string; url?: string; mode?: 'deep' | 'sys' },
): FolderStore {
  const nextFolders = store.folders.map((folder) => {
    const filtered = folder.chatIds.filter(id => id !== chatId)
    if (folderId !== null && folder.id === folderId) {
      return { ...folder, chatIds: [chatId, ...filtered] }
    }
    return { ...folder, chatIds: filtered }
  })
  const nextIndex = { ...store.chatIndex }
  const prevEntry = nextIndex[chatId]
  const resolvedMode = meta?.mode ?? prevEntry?.mode
  if (meta?.url) {
    nextIndex[chatId] = {
      title: meta.title?.trim() || prevEntry?.title || '未命名对话',
      url: meta.url.trim(),
      updatedAt: Date.now(),
      ...(resolvedMode !== undefined ? { mode: resolvedMode } : {}),
    }
  } else if (prevEntry && meta?.mode) {
    nextIndex[chatId] = { ...prevEntry, mode: meta.mode, updatedAt: Date.now() }
  }
  return {
    folders: nextFolders,
    chatIndex: nextIndex,
    ...(store.hideCategorized !== undefined ? { hideCategorized: store.hideCategorized } : {}),
  }
}

const PLACEHOLDER_TITLE_RE = /^(google\s*gemini|gemini|新对话|未命名对话|当前对话|new\s*chat)$/i

function pickBetterTitle(incoming: string | undefined, existing: string | undefined, fallback = '新对话'): string {
  const inc = incoming?.trim() ?? ''
  const ext = existing?.trim() ?? ''
  if (inc && !PLACEHOLDER_TITLE_RE.test(inc)) return inc
  if (ext && !PLACEHOLDER_TITLE_RE.test(ext)) return ext
  return inc || ext || fallback
}

export function setChatLockedMode(
  store: FolderStore,
  chatId: string,
  mode: 'deep' | 'sys',
  meta?: { title?: string; url?: string },
): FolderStore {
  const prev = store.chatIndex[chatId]
  return {
    ...store,
    chatIndex: {
      ...store.chatIndex,
      [chatId]: {
        title: pickBetterTitle(meta?.title, prev?.title, '新对话'),
        url: meta?.url?.trim() || prev?.url || `https://gemini.google.com/app/${chatId}`,
        updatedAt: Date.now(),
        mode,
      },
    },
  }
}

export function findFolderOfChat(store: FolderStore, chatId: string): ChatFolder | null {
  return store.folders.find(f => f.chatIds.includes(chatId)) ?? null
}

export async function loadFolderStore(): Promise<FolderStore> {
  const raw = await chrome.storage.local.get([FOLDER_STORAGE_KEY])
  return normalizeFolderStore(raw[FOLDER_STORAGE_KEY])
}

export async function saveFolderStore(store: FolderStore): Promise<FolderStore> {
  const normalized = normalizeFolderStore(store)
  await chrome.storage.local.set({ [FOLDER_STORAGE_KEY]: normalized })
  return normalized
}

export function exportFolderBackupJson(store: FolderStore): string {
  return JSON.stringify({
    version: 1,
    exportedAt: new Date().toISOString(),
    ...normalizeFolderStore(store),
  }, null, 2)
}

export function parseFolderBackupJson(rawText: string): FolderStore | null {
  try {
    const parsed: unknown = JSON.parse(rawText)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const obj = parsed as Record<string, unknown>
    if (!Array.isArray(obj.folders)) return null
    return normalizeFolderStore(obj)
  } catch {
    return null
  }
}
