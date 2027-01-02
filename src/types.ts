import type { FolderStore } from './folders.ts'

export type LearnMode = 'deep' | 'sys'
export type DrawerLayoutMode = 'overlay' | 'push'

export interface BridgeSettings {
  serverUrl: string
  cwd: string
  mode: LearnMode
  cleanUi: boolean
  drawerWidth: number
  drawerMode: DrawerLayoutMode
  /** Active runtime flag derived from the current chat's folder `enableLearn` setting. */
  activeEnableLearn: boolean
}

export const DEFAULT_SETTINGS: BridgeSettings = {
  serverUrl: 'http://127.0.0.1:17321',
  cwd: '',
  mode: 'deep',
  cleanUi: false,
  drawerWidth: 340,
  drawerMode: 'push',
  activeEnableLearn: true,
}

export interface PendingFork {
  forkBlock: string
  nodeId: string
  nodeName: string
  sourceChatId: string
  sourceChatTitle: string
  sourceTurnHash: string
  preview: string
  folderId?: string
  boundCwd?: string
  suggestedMode?: LearnMode
}

export type BridgeMessage =
  | { type: 'GET_SETTINGS' }
  | { type: 'SAVE_SETTINGS'; patch: Partial<BridgeSettings> }
  | { type: 'API_REQUEST'; path: string; method?: 'GET' | 'POST'; body?: Record<string, unknown> }
  | {
    type: 'AFTER_TURN'
    userInput: string
    assistantReply: string
    mode?: LearnMode
    chatId?: string
    chatTitle?: string
    forkedFrom?: { chatId: string; turnHash: string }
  }
  | { type: 'SYNC_ACTIVE'; enabled: boolean; cwd?: string; chatId?: string; mode?: LearnMode; hasPendingFork?: boolean }
  | { type: 'MCP_ACTIVITY' }
  | { type: 'CLEAR_PENDING_FORK'; cwd?: string }
  | { type: 'FILL_INPUT'; text: string; submit?: boolean }
  | { type: 'SET_CLEAN_UI'; enabled: boolean }
  | { type: 'TOGGLE_DRAWER' }
  | { type: 'OPEN_NEW_CHAT_WITH_MEMORY'; text: string }
  | { type: 'GET_FOLDERS' }
  | { type: 'SAVE_FOLDERS'; store: FolderStore }
  | { type: 'UPDATE_CHAT_TITLES'; patches: Record<string, { title: string; url: string }> }
  | { type: 'ASSIGN_CHAT'; chatId: string; folderId: string | null; title?: string; url?: string }
  | { type: 'CHAT_SWITCHED'; chatId: string | null; title?: string; url?: string; pendingFolderId?: string | null; hasPendingFork?: boolean }
  | { type: 'FOLDER_NEW_CHAT'; folderId: string }
  | { type: 'LOCK_CHAT_MODE'; chatId: string; mode: LearnMode; title?: string; url?: string }
  | { type: 'ACTIVE_MODE_CHANGED'; mode: LearnMode; locked: boolean }
  | { type: 'LEARN_STATE_CHANGED'; enableLearn: boolean; cwd?: string }
  | { type: 'ACTIVE_CWD_CHANGED'; cwd: string; chatId: string | null }
  | { type: 'FOLDERS_UPDATED'; store: FolderStore }
