import { useCallback, useEffect, useMemo, useState } from 'react'
import { LearnGraph } from './LearnGraph.tsx'
import type { LearnGraphNode } from './LearnGraph.tsx'
import { DEFAULT_SETTINGS } from '../types.ts'
import type { BridgeMessage, BridgeSettings, DrawerLayoutMode, LearnMode, PendingFork } from '../types.ts'
import { extractChatId, navigateToGeminiChat } from '../adapter.ts'
import { PENDING_JUMP_KEY } from '../jumpToEvidence.ts'
import { exportFolderBackupJson, parseFolderBackupJson } from '../folders.ts'
import type { FolderStore } from '../folders.ts'

type NodeStatus = LearnGraphNode['status']

interface LearnNode extends LearnGraphNode {
  readonly modes: readonly LearnMode[]
}
interface ChallengeState {
  readonly challenge_id: string
  readonly target_nodes: readonly string[]
  readonly current_step: 'locate' | 'derive' | 'boundary'
  readonly failed_premises: readonly string[]
  readonly return_stack: readonly string[]
}
interface PatchEntry {
  readonly timestamp: string
  readonly mode: LearnMode
  readonly op: string
  readonly patch: unknown
}
interface LearnSnapshot {
  readonly cwd: string | null
  readonly hasData: boolean
  readonly focusNodeId: string | null
  readonly challenge: ChallengeState | null
  readonly nodes: readonly LearnNode[]
  readonly threads: readonly string[]
  readonly recentPatches: readonly PatchEntry[]
}

const OP_LABELS: Record<string, string> = {
  upsert_node: '更新节点',
  update_facet: '更新侧面',
  add_thread: '新增支线',
  add_misconception: '新增误区',
}

async function safeSendMessage<T>(msg: Record<string, unknown>): Promise<T | null> {
  try {
    return (await chrome.runtime.sendMessage(msg)) as T
  } catch {
    return null
  }
}

async function callApi(path: string, method: 'GET' | 'POST' = 'GET', body?: Record<string, unknown>): Promise<LearnSnapshot | null> {
  const res = await safeSendMessage<{ ok?: boolean; data?: { state?: LearnSnapshot } & LearnSnapshot }>({
    type: 'API_REQUEST',
    path,
    method,
    body,
  })
  if (!res?.ok || !res.data) return null
  return (res.data.state ?? res.data) as LearnSnapshot
}

function patchClock(ts: string): string {
  const m = /T(\d{2}:\d{2})/.exec(ts)
  return m?.[1] ?? ts.slice(0, 5)
}

function patchTarget(patch: unknown): string {
  if (patch && typeof patch === 'object' && 'id' in patch && typeof (patch as { id?: unknown }).id === 'string') {
    return ` · ${(patch as { id: string }).id}`
  }
  return ''
}

interface EvidenceItem {
  readonly chatId: string
  readonly chatTitle: string
  readonly turnHash: string
  readonly ts: number
  readonly mode?: LearnMode
  readonly userSnippet: string
  readonly assistantSnippet: string
}

export interface DrawerAppProps {
  modeOverride?: LearnMode
  modeLocked?: boolean
  onFillPrompt: (text: string, submit?: boolean) => boolean
  onCaptureCurrentTurn: () => Promise<boolean>
  onToggleCleanUi: (enabled: boolean) => void
  onChangeLayoutMode: (mode: DrawerLayoutMode) => void
  onForkNewChat: (fork: PendingFork) => void
  onClose: () => void
}

export function DrawerApp({
  modeOverride,
  modeLocked,
  onFillPrompt,
  onCaptureCurrentTurn,
  onToggleCleanUi,
  onChangeLayoutMode,
  onForkNewChat,
  onClose,
}: DrawerAppProps) {
  const [settings, setSettings] = useState<BridgeSettings>(DEFAULT_SETTINGS)
  const [showConfig, setShowConfig] = useState(false)
  const [snap, setSnap] = useState<LearnSnapshot | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [evidences, setEvidences] = useState<readonly EvidenceItem[]>([])
  const [expandedTurn, setExpandedTurn] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  const [toast, setToast] = useState('')
  const [pathname, setPathname] = useState(() => location.pathname)

  const checkHasChatContext = useCallback((pathVal: string): boolean => {
    if (extractChatId(pathVal) !== null) return true
    try {
      if (sessionStorage.getItem('lh_pending_new_chat_folder')) return true
      if (sessionStorage.getItem('lh_pending_fork')) return true
    } catch { /* ignore */ }
    return false
  }, [])
  const hasChatContext = checkHasChatContext(pathname)

  useEffect(() => {
    const syncPath = (): void => {
      setPathname((prev) => {
        if (prev === location.pathname) return prev
        const nextId = extractChatId(location.pathname)
        void safeSendMessage<{ enableLearn?: boolean; cwd?: string }>({
          type: 'CHAT_SWITCHED',
          chatId: nextId,
          url: location.href,
        }).then((cur) => {
          if (!cur) return
          setSettings(s => ({
            ...s,
            ...(typeof cur.enableLearn === 'boolean' ? { activeEnableLearn: cur.enableLearn } : {}),
            ...(cur.cwd ? { cwd: cur.cwd } : {}),
          }))
        })
        return location.pathname
      })
    }
    window.addEventListener('popstate', syncPath)
    const t = setInterval(syncPath, 600)
    return () => {
      window.removeEventListener('popstate', syncPath)
      clearInterval(t)
    }
  }, [])

  const showToast = useCallback((text: string) => {
    setToast(text)
    setTimeout(() => { setToast(prev => prev === text ? '' : prev) }, 2200)
  }, [])

  const loadSettings = useCallback(async () => {
    const s = await safeSendMessage<BridgeSettings>({ type: 'GET_SETTINGS' })
    const chatId = extractChatId(location.pathname)
    // Always resolve ground-truth enableLearn/cwd for THIS tab's chatId so another tab's
    // plain-chat folder can never leave this subject chat stuck in "普通对话".
    const cur = await safeSendMessage<{ enableLearn?: boolean; cwd?: string }>({
      type: 'CHAT_SWITCHED',
      chatId,
      url: location.href,
    })
    if (s) {
      const next: BridgeSettings = {
        ...s,
        activeEnableLearn: typeof cur?.enableLearn === 'boolean' ? cur.enableLearn : s.activeEnableLearn,
        cwd: cur?.cwd ? cur.cwd : s.cwd,
      }
      setSettings(next)
      onChangeLayoutMode(next.drawerMode)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const refresh = useCallback(async (cwdOverride?: string) => {
    if (!checkHasChatContext(location.pathname) && !cwdOverride) {
      setSnap(null)
      setSelectedId(null)
      setEvidences([])
      setExpandedTurn(null)
      return
    }
    const cwd = (cwdOverride ?? settings.cwd).trim()
    const path = cwd ? `/api/learn-memory/state?cwd=${encodeURIComponent(cwd)}` : '/api/learn-memory/state'
    const next = await callApi(path)
    if (next) {
      setSnap(next)
      setOffline(false)
    } else {
      setOffline(true)
    }
  }, [settings.cwd, checkHasChatContext])

  useEffect(() => {
    void loadSettings()
  }, [loadSettings])

  useEffect(() => {
    void refresh()
    const t = setInterval(() => { void refresh() }, 4000)
    return () => { clearInterval(t) }
  }, [refresh])

  useEffect(() => {
    const listener = (raw: unknown): void => {
      const msg = raw as BridgeMessage
      if (!msg) return
      if (msg.type === 'ACTIVE_CWD_CHANGED' && msg.cwd) {
        setSettings(prev => ({ ...prev, cwd: msg.cwd }))
        setSelectedId(null)
        setExpandedTurn(null)
        void refresh(msg.cwd)
      } else if (msg.type === 'LEARN_STATE_CHANGED') {
        setSettings(prev => ({
          ...prev,
          activeEnableLearn: msg.enableLearn,
          ...(msg.cwd ? { cwd: msg.cwd } : {}),
        }))
        if (msg.cwd) void refresh(msg.cwd)
      }
    }
    chrome.runtime.onMessage.addListener(listener)
    return () => { chrome.runtime.onMessage.removeListener(listener) }
  }, [refresh])

  const updateSettings = async (patch: Partial<BridgeSettings>) => {
    const next = await safeSendMessage<BridgeSettings>({ type: 'SAVE_SETTINGS', patch })
    if (next) {
      setSettings(next)
      if (patch.cleanUi !== undefined) onToggleCleanUi(next.cleanUi)
      if (patch.drawerMode !== undefined) onChangeLayoutMode(next.drawerMode)
      if (patch.cwd !== undefined || patch.serverUrl !== undefined) void refresh(next.cwd)
    }
  }

  const exportBackup = async () => {
    const store = await safeSendMessage<FolderStore>({ type: 'GET_FOLDERS' })
    if (!store) { showToast('扩展已更新，请按 F5 刷新页面'); return }
    const json = exportFolderBackupJson(store)
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `gemini-learn-folders-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    showToast('已导出分类备份')
  }

  const importBackup = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'application/json,.json'
    input.onchange = async () => {
      const file = input.files?.[0]
      if (!file) return
      const parsed = parseFolderBackupJson(await file.text())
      if (!parsed) { showToast('备份格式无效'); return }
      await safeSendMessage({ type: 'SAVE_FOLDERS', store: parsed })
      showToast(`已导入 ${parsed.folders.length} 个分类`)
    }
    try {
      input.style.display = 'none'
      document.body.appendChild(input)
      input.click()
    } catch {
      showToast('无法打开文件选择器')
    } finally {
      setTimeout(() => { input.remove() }, 1000)
    }
  }

  const effectiveMode: LearnMode = modeOverride ?? settings.mode
  const modeNodes = useMemo(
    () => (snap?.nodes ?? []).filter(n => n.modes.includes(effectiveMode)),
    [snap?.nodes, effectiveMode],
  )
  const modeThreads = useMemo(
    () => (effectiveMode === 'deep' ? (snap?.threads ?? []) : []),
    [effectiveMode, snap?.threads],
  )
  const rawFocusId = selectedId
    ?? (snap?.focusNodeId && modeNodes.some(n => n.id === snap.focusNodeId) ? snap.focusNodeId : null)
    ?? modeNodes[0]?.id
    ?? null
  const focusId = rawFocusId && rawFocusId.startsWith('thread:') ? rawFocusId.slice(7) : rawFocusId
  const challenge = snap?.challenge ?? null
  const activeCwd = settings.cwd.trim() || snap?.cwd || ''

  // Fetch provenance snippets whenever the focused node changes.
  useEffect(() => {
    if (!hasChatContext || !activeCwd || !focusId || settings.activeEnableLearn === false) {
      setEvidences([])
      return
    }
    let cancelled = false
    const qs = `cwd=${encodeURIComponent(activeCwd)}&nodeId=${encodeURIComponent(focusId)}&nodeName=${encodeURIComponent(focusId)}`
    void safeSendMessage<{ ok?: boolean; data?: { evidences?: EvidenceItem[] } }>({
      type: 'API_REQUEST',
      path: `/api/learn-memory/node-evidences?${qs}`,
      method: 'GET',
    }).then((res) => {
      if (!cancelled) setEvidences(Array.isArray(res?.data?.evidences) ? res.data.evidences : [])
    })
    return () => { cancelled = true }
  }, [hasChatContext, activeCwd, focusId, settings.activeEnableLearn])

  const forkFromEvidence = async (ev: EvidenceItem) => {
    if (!activeCwd || !focusId) return
    const res = await safeSendMessage<{
      ok?: boolean
      data?: { forkBlock?: string; sourceChatTitle?: string; mode?: LearnMode; preview?: string }
    }>({
      type: 'API_REQUEST',
      path: '/api/learn-memory/fork-context',
      method: 'POST',
      body: { cwd: activeCwd, nodeId: focusId, chatId: ev.chatId, turnHash: ev.turnHash },
    })
    if (!res?.ok || !res.data?.forkBlock) {
      showToast('未能提取该片段上下文')
      return
    }
    const store = await safeSendMessage<FolderStore>({ type: 'GET_FOLDERS' })
    const curFolder = store?.folders?.find(f => f.chatIds.includes(ev.chatId))
    onForkNewChat({
      forkBlock: res.data.forkBlock,
      nodeId: focusId,
      nodeName: focusId,
      sourceChatId: ev.chatId,
      sourceChatTitle: res.data.sourceChatTitle || ev.chatTitle,
      sourceTurnHash: ev.turnHash,
      preview: res.data.preview || ev.userSnippet,
      ...(curFolder ? { folderId: curFolder.id } : {}),
      boundCwd: activeCwd,
      ...(res.data.mode ?? ev.mode ? { suggestedMode: res.data.mode ?? ev.mode } : {}),
    })
  }

  const mutateChallenge = async (body: Record<string, unknown>) => {
    const next = await callApi('/api/learn-memory/challenge', 'POST', { cwd: activeCwd, ...body })
    if (next) setSnap(next)
  }

  const setNodeStatus = async (nodeId: string, nextStatus: NodeStatus) => {
    const next = await callApi('/api/learn-memory/status', 'POST', { cwd: activeCwd, nodeId, nextStatus })
    if (next) {
      setSnap(next)
      return
    }
    showToast('该节点尚未落盘，先提问学习后再改色')
  }

  const undo = async () => {
    const next = await callApi('/api/learn-memory/undo', 'POST', { cwd: activeCwd })
    if (next) setSnap(next)
  }

  const openNewWithMemory = async () => {
    const res = await safeSendMessage<{ ok?: boolean; data?: { contextBlock?: string } }>({
      type: 'API_REQUEST',
      path: '/api/learn-memory/before-turn',
      method: 'POST',
      body: { cwd: activeCwd, mode: effectiveMode, userInput: focusId ?? '当前进度' },
    })
    const block = res?.data?.contextBlock ?? ''
    const prompt = block ? `${block}\n请基于以上学习进度继续带我学习。` : '请继续带我学习。'
    await safeSendMessage({ type: 'OPEN_NEW_CHAT_WITH_MEMORY', text: prompt })
  }

  const log = (snap?.recentPatches ?? []).slice(0, 5)
  const dots: Array<{ status: NodeStatus; color: string; title: string }> = [
    { status: 'exposed', color: '#f59e0b', title: '刚接触' },
    { status: 'familiar', color: '#3b82f6', title: '差不多懂了' },
    { status: 'mastered', color: '#22c55e', title: '完全掌握' },
    { status: 'fading', color: '#ef4444', title: '存在误区' },
  ]

  return (
    <div className="lh-panel">
      <header className="lh-header">
        <span
          className={`lh-pill lh-pill-readonly ${
            settings.activeEnableLearn === false
              ? 'lh-pill-plain'
              : effectiveMode === 'deep' ? 'lh-pill-deep' : 'lh-pill-sys'
          }`}
          title={
            settings.activeEnableLearn === false
              ? '当前分类已关闭学习节点'
              : modeLocked ? '本对话模式已锁定（如需切换请新开对话）' : '新建对话预选模式（请在输入框左侧切换）'
          }
        >
          {settings.activeEnableLearn === false
            ? '普通对话'
            : effectiveMode === 'deep' ? 'Deep 深究' : 'Sys 系统'}
        </span>
        <span className="lh-header-right">
          {settings.activeEnableLearn !== false && effectiveMode === 'sys' && challenge !== null && challenge.return_stack.length > 0 && (
            <button type="button" className="lh-ghost" onClick={() => { void mutateChallenge({ action: 'return' }) }}>返回断点</button>
          )}
          <button
            type="button"
            className="lh-ghost"
            title={settings.drawerMode === 'overlay' ? '当前悬浮覆盖正文（点击改为推开正文）' : '当前推开正文（点击改为悬浮覆盖）'}
            onClick={() => { void updateSettings({ drawerMode: settings.drawerMode === 'overlay' ? 'push' : 'overlay' }) }}
          >
            {settings.drawerMode === 'overlay' ? '悬浮' : '推开'}
          </button>
          <button
            type="button"
            className="lh-ghost"
            title="补录当前页面最后一轮对话到记忆"
            onClick={() => {
              void onCaptureCurrentTurn().then((ok) => { showToast(ok ? '已补录当前对话' : '未检测到对话') })
            }}
          >
            补录
          </button>
          <button type="button" className="lh-ghost" title="带记忆开新对话" onClick={() => { void openNewWithMemory() }}>新对话</button>
          <button type="button" className="lh-ghost" onClick={() => { setShowConfig(v => !v) }}>设置</button>
          <button type="button" className="lh-ghost" title="收起抽屉 (Esc / 左 Alt)" onClick={onClose}>×</button>
        </span>
      </header>

      {offline && (
        <div className="lh-status-bar">
          <span>未连接本地服务</span>
          <button type="button" className="lh-ghost" style={{ color: '#fde68a' }} onClick={() => { void refresh() }}>重试</button>
        </div>
      )}

      {showConfig && (
        <div className="lh-config">
          <div className="lh-config-row">
            <input
              className="lh-input"
              placeholder="本地服务地址 http://127.0.0.1:17321"
              value={settings.serverUrl}
              onChange={(e) => { void updateSettings({ serverUrl: e.target.value }) }}
            />
          </div>
          <div className="lh-config-row">
            <input
              className="lh-input"
              placeholder="学习项目路径 cwd"
              value={settings.cwd}
              onChange={(e) => { void updateSettings({ cwd: e.target.value }) }}
            />
          </div>
          <div className="lh-config-row" style={{ justifyContent: 'space-between' }}>
            <label className="lh-check">
              <input
                type="checkbox"
                checked={settings.cleanUi}
                onChange={(e) => { void updateSettings({ cleanUi: e.target.checked }) }}
              />
              隐藏网页推广/页脚
            </label>
            <span className="lh-action-btns">
              <button type="button" className="lh-ghost" onClick={() => { void exportBackup() }}>导出</button>
              <button type="button" className="lh-ghost" onClick={importBackup}>导入</button>
            </span>
          </div>
          {toast && <div className="lh-toast">{toast}</div>}
        </div>
      )}

      {!showConfig && toast && (
        <div className="lh-status-bar" style={{ background: 'rgba(59,130,246,0.12)', borderColor: 'rgba(59,130,246,0.22)', color: '#bfdbfe' }}>
          <span>{toast}</span>
        </div>
      )}

      {!hasChatContext ? (
        <div className="lh-body" style={{ flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '24px 16px' }}>
          <div className="lh-empty">当前是未开始的首页对话，从左侧「学习分类」打开对话或点 + 新建学习对话后显示对应节点。</div>
        </div>
      ) : settings.activeEnableLearn === false ? (
        <div className="lh-body" style={{ flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-start', paddingTop: '24px' }}>
          <div className="lh-plain-notice">当前分类已关闭学习节点（普通对话）</div>
          <div style={{ color: '#737a86', fontSize: '11px', padding: '0 16px', textAlign: 'center', lineHeight: '17px' }}>
            本分类不会注入 [LH_CTX] 上下文，也不会修改知识图谱或 Obsidian 笔记。
          </div>
        </div>
      ) : (
        <>
          {modeNodes.length > 0 && focusId !== null && (
            <div className="lh-action-bar">
              {effectiveMode === 'sys' && challenge !== null ? (() => {
                const activeTarget = challenge.target_nodes[0] ?? null
                const targetNode = activeTarget ? modeNodes.find(n => n.id === activeTarget) : undefined
                const drillId = (selectedId && selectedId !== activeTarget ? selectedId : targetNode?.prereqs?.find(id => id !== activeTarget)) ?? null
                return (
                  <>
                    <span className="lh-challenge-label">挑战：{challenge.target_nodes.join('、')}{challenge.return_stack.length > 0 ? `（栈 ${challenge.return_stack.length}）` : ''}</span>
                    <span className="lh-action-btns">
                      {drillId && <button type="button" className="lh-ghost" onClick={() => { void mutateChallenge({ action: 'drill', prereqNodeId: drillId }) }}>下钻</button>}
                      <button type="button" className="lh-ghost" onClick={() => { void mutateChallenge({ action: 'settle' }) }}>结算</button>
                    </span>
                  </>
                )
              })() : (() => {
                const cur = modeNodes.find(n => n.id === focusId)?.status ?? 'unseen'
                return (
                  <>
                    <span className="lh-action-label">{focusId}</span>
                    <span className="lh-action-btns">
                      <span className="lh-dot-row">
                        {dots.map(d => {
                          const active = cur === d.status || (d.status === 'mastered' && cur === 'verified')
                          return (
                            <button
                              key={d.status}
                              type="button"
                              className="lh-dot-btn"
                              title={`标记为：${d.title}`}
                              onClick={() => { void setNodeStatus(focusId, d.status) }}
                              style={{
                                width: active ? '10px' : '8px',
                                height: active ? '10px' : '8px',
                                background: d.color,
                                border: active ? '1.5px solid #f8fafc' : '1px solid transparent',
                                opacity: active ? 1 : 0.42,
                              }}
                            />
                          )
                        })}
                      </span>
                      <button
                        type="button"
                        className="lh-ghost"
                        title="直接填入当前 Gemini 输入框"
                        onClick={() => { onFillPrompt(`我想继续弄懂「${focusId}」，请先判断我可能的盲区。`, false) }}
                      >
                        提问
                      </button>
                      {effectiveMode === 'sys' && (
                        <button type="button" className="lh-ghost" onClick={() => { void mutateChallenge({ action: 'start', target_nodes: [focusId] }) }}>挑战</button>
                      )}
                    </span>
                  </>
                )
              })()}
            </div>
          )}

          <div className="lh-body">
            {modeNodes.length === 0 && modeThreads.length === 0 ? (
              <div className="lh-empty">{offline ? '点击上方「重试」或先启动本地桥接服务' : (activeCwd ? '开始第一轮学习后自动记录进度' : '点击右上角「设置」填写学习项目路径 cwd')}</div>
            ) : (
              <LearnGraph
                mode={effectiveMode}
                nodes={modeNodes}
                focusNodeId={focusId}
                roadmaps={{}}
                threads={modeThreads}
                challengeTargets={effectiveMode === 'sys' ? (challenge?.target_nodes ?? []) : []}
                onSelectFocus={(id) => { setSelectedId(id); setExpandedTurn(null) }}
                onCycleFacet={() => {}}
              />
            )}
          </div>

          {focusId !== null && evidences.length > 0 && (
            <div className="lh-evidences">
              <div className="lh-ev-head">
                <span>来源片段 ({evidences.length})</span>
                <span style={{ color: '#6b7280' }}>{focusId}</span>
              </div>
              {evidences.map((ev) => {
                const isOpen = expandedTurn === ev.turnHash
                const dt = new Date(ev.ts)
                const shortTime = `${dt.getMonth() + 1}/${dt.getDate()} ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`
                return (
                  <div
                    key={`${ev.chatId}-${ev.turnHash}`}
                    className="lh-ev-item"
                    onClick={() => { setExpandedTurn(isOpen ? null : ev.turnHash) }}
                  >
                    <div className="lh-ev-meta">
                      <span className="lh-ev-title">{ev.chatTitle}</span>
                      <span className="lh-ev-time">{shortTime}</span>
                    </div>
                    <div className="lh-ev-snippet">Q: {ev.userSnippet} / A: {ev.assistantSnippet}</div>
                    {isOpen && (
                      <div className="lh-ev-actions" onClick={(e) => { e.stopPropagation() }}>
                        <button
                          type="button"
                          className="lh-ev-btn lh-ev-btn-primary"
                          onClick={() => { void forkFromEvidence(ev) }}
                        >
                          继承此片段开新对话
                        </button>
                        <button
                          type="button"
                          className="lh-ev-btn"
                          onClick={() => {
                            try {
                              sessionStorage.setItem(PENDING_JUMP_KEY, JSON.stringify({
                                chatId: ev.chatId,
                                userSnippet: ev.userSnippet,
                                assistantSnippet: ev.assistantSnippet,
                                ts: Date.now(),
                              }))
                            } catch { /* ignore */ }
                            if (extractChatId(location.pathname) === ev.chatId) {
                              window.dispatchEvent(new CustomEvent('lh-jump-evidence'))
                              return
                            }
                            navigateToGeminiChat(`https://gemini.google.com/app/${ev.chatId}`, ev.chatId)
                          }}
                        >
                          跳转原对话
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}

      <footer className="lh-footer">
        <div className="lh-footer-head">
          <span className="lh-footer-title">后台记忆日志</span>
          <button type="button" className="lh-ghost" disabled={log.length === 0} onClick={() => { void undo() }}>撤销最近一条</button>
        </div>
        {log.length === 0 ? (
          <div style={{ color: '#6b7280', fontSize: '11px' }}>暂无记录</div>
        ) : log.map((entry, idx) => (
          <div key={`${entry.timestamp}-${entry.op}-${idx}`} className="lh-log-line">
            <span className="lh-log-time">{patchClock(entry.timestamp)}</span>
            <span className="lh-log-text">{entry.mode === 'deep' ? '深究' : '系统'} · {OP_LABELS[entry.op] ?? entry.op}{patchTarget(entry.patch)}</span>
          </div>
        ))}
      </footer>
    </div>
  )
}
