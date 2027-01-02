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
  readonly note?: string
}
interface ChallengeState {
  readonly challenge_id: string
  readonly target_nodes: readonly string[]
  readonly current_step: 'locate' | 'derive' | 'boundary'
  readonly failed_premises: readonly string[]
  readonly return_stack: readonly string[]
}
interface GraphSummary {
  readonly id: string
  readonly name: string
  readonly nodeCount: number
}
interface LearnSnapshot {
  readonly cwd: string | null
  readonly hasData: boolean
  readonly activeGraphId?: string
  readonly activeGraphName?: string
  readonly graphs?: readonly GraphSummary[]
  readonly focusNodeId: string | null
  readonly challenge: ChallengeState | null
  readonly nodes: readonly LearnNode[]
  readonly threads: readonly string[]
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
  const [selectedGraphId, setSelectedGraphId] = useState<string | null>(null)
  const [graphEditor, setGraphEditor] = useState<{ mode: 'create' | 'rename'; value: string } | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editingNote, setEditingNote] = useState(false)
  const [noteDraft, setNoteDraft] = useState('')
  const [savingNote, setSavingNote] = useState(false)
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

  const refresh = useCallback(async (cwdOverride?: string, graphOverride?: string | null) => {
    if (!checkHasChatContext(location.pathname) && !cwdOverride) {
      setSnap(null)
      setSelectedId(null)
      setEvidences([])
      setExpandedTurn(null)
      return
    }
    const cwd = (cwdOverride ?? settings.cwd).trim()
    const gRef = graphOverride === undefined ? selectedGraphId : graphOverride
    const qs: string[] = []
    if (cwd) qs.push(`cwd=${encodeURIComponent(cwd)}`)
    if (gRef) qs.push(`graph=${encodeURIComponent(gRef)}`)
    const path = qs.length > 0 ? `/api/learn-memory/state?${qs.join('&')}` : '/api/learn-memory/state'
    const next = await callApi(path)
    if (next) {
      setSnap(next)
      if (next.activeGraphId) setSelectedGraphId(next.activeGraphId)
      setOffline(false)
    } else {
      setOffline(true)
    }
  }, [settings.cwd, selectedGraphId, checkHasChatContext])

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
        setSelectedGraphId(null)
        setSelectedId(null)
        setExpandedTurn(null)
        setGraphEditor(null)
        void refresh(msg.cwd, null)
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
  // Unified subject graph: `deep` and `sys` change Gemini's teaching style and graph layout,
  // NOT which nodes belong to the subject's total knowledge graph.
  const modeNodes = useMemo(
    () => snap?.nodes ?? [],
    [snap?.nodes],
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
  const activeGraphId = selectedGraphId ?? snap?.activeGraphId ?? 'default'
  const focusNode = focusId ? modeNodes.find(n => n.id === focusId) : undefined
  const focusNote = focusNode?.note?.trim() ?? ''

  useEffect(() => {
    setEditingNote(false)
  }, [focusId, activeGraphId, activeCwd])
  const graphsList: readonly GraphSummary[] = snap?.graphs && snap.graphs.length > 0
    ? snap.graphs
    : [{ id: activeGraphId, name: snap?.activeGraphName ?? '总星图', nodeCount: modeNodes.length }]
  const activeGraphName = graphsList.find(g => g.id === activeGraphId)?.name ?? snap?.activeGraphName ?? '总星图'

  const manageGraph = async (action: 'create' | 'rename' | 'select', params: { graphName?: string; newName?: string }) => {
    if (!activeCwd) { showToast('请先设置学习项目路径 cwd'); return }
    const res = await safeSendMessage<{
      ok?: boolean
      data?: { ok?: boolean; error?: string; state?: LearnSnapshot; graph?: { id: string; name: string } }
    }>({
      type: 'API_REQUEST',
      path: '/api/learn-memory/graphs',
      method: 'POST',
      body: {
        cwd: activeCwd,
        action,
        ...(params.graphName ? { graphName: params.graphName, name: params.graphName } : {}),
        ...(params.newName ? { newName: params.newName } : {}),
      },
    })
    const nextState = res?.data?.state
    if (!res?.ok || !res.data?.ok || !nextState) {
      const err = res?.data?.error
      showToast(err === 'duplicate_name' ? '已存在同名星图' : (err === 'not_found' ? '未找到该星图' : '星图操作失败，请确认本地服务已重启'))
      return
    }
    setSnap(nextState)
    if (nextState.activeGraphId) setSelectedGraphId(nextState.activeGraphId)
    setSelectedId(null)
    setExpandedTurn(null)
    setGraphEditor(null)
    if (action === 'create') showToast(`已新建星图：${params.graphName ?? ''}`)
    else if (action === 'rename') showToast(`已改名为：${params.newName ?? ''}`)
  }

  const submitGraphEditor = () => {
    if (!graphEditor) return
    const trimmed = graphEditor.value.trim()
    if (!trimmed) { showToast('请输入星图名称'); return }
    if (graphEditor.mode === 'create') {
      void manageGraph('create', { graphName: trimmed })
    } else {
      void manageGraph('rename', { graphName: activeGraphId, newName: trimmed })
    }
  }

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
    const next = await callApi('/api/learn-memory/challenge', 'POST', { cwd: activeCwd, graph: activeGraphId, ...body })
    if (next) setSnap(next)
  }

  const setNodeStatus = async (nodeId: string, nextStatus: NodeStatus) => {
    const next = await callApi('/api/learn-memory/status', 'POST', { cwd: activeCwd, graph: activeGraphId, nodeId, nextStatus })
    if (next) {
      setSnap(next)
      return
    }
    showToast('该节点尚未落盘，先提问学习后再改色')
  }

  const saveNodeNote = async (nodeId: string, nextNote: string) => {
    if (savingNote) return
    setSavingNote(true)
    try {
      const next = await callApi('/api/learn-memory/note', 'POST', {
        cwd: activeCwd,
        graph: activeGraphId,
        nodeId,
        note: nextNote,
      })
      if (next) {
        setSnap(next)
        setEditingNote(false)
        showToast('已保存小笔记')
      } else {
        showToast('保存失败，请确认本地服务已重启')
      }
    } finally {
      setSavingNote(false)
    }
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
          <div className="lh-graph-bar">
            <select
              className="lh-graph-select"
              value={activeGraphId}
              title="切换当前项目的知识星图"
              onChange={(e) => { void manageGraph('select', { graphName: e.target.value }) }}
            >
              {graphsList.map(g => (
                <option key={g.id} value={g.id}>{g.name} ({g.nodeCount})</option>
              ))}
            </select>
            <span className="lh-action-btns">
              <button
                type="button"
                className="lh-ghost"
                onClick={() => { setGraphEditor({ mode: 'create', value: '' }) }}
              >
                + 新建
              </button>
              <button
                type="button"
                className="lh-ghost"
                onClick={() => { setGraphEditor({ mode: 'rename', value: activeGraphName }) }}
              >
                改名
              </button>
            </span>
          </div>

          {graphEditor !== null && (
            <div className="lh-graph-editor">
              <input
                className="lh-input"
                autoFocus
                placeholder={graphEditor.mode === 'create' ? '输入新星图名称（如：语法星图）' : '输入新名称'}
                value={graphEditor.value}
                onChange={(e) => { setGraphEditor(prev => prev ? { ...prev, value: e.target.value } : null) }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submitGraphEditor()
                  else if (e.key === 'Escape') setGraphEditor(null)
                }}
              />
              <button type="button" className="lh-ghost" style={{ color: '#93c5fd' }} onClick={submitGraphEditor}>确定</button>
              <button type="button" className="lh-ghost" onClick={() => { setGraphEditor(null) }}>取消</button>
            </div>
          )}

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

          {modeNodes.length > 0 && focusId !== null && (
            <div className="lh-node-note">
              <div className="lh-note-head">
                <span>小笔记</span>
                <span className="lh-action-btns">
                  {editingNote ? (
                    <>
                      <button
                        type="button"
                        className="lh-ghost"
                        style={{ color: '#93c5fd' }}
                        disabled={savingNote}
                        onClick={() => { void saveNodeNote(focusId, noteDraft) }}
                      >
                        保存
                      </button>
                      <button
                        type="button"
                        className="lh-ghost"
                        disabled={savingNote}
                        onClick={() => { setEditingNote(false) }}
                      >
                        取消
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="lh-ghost"
                      onClick={() => {
                        setNoteDraft(focusNote)
                        setEditingNote(true)
                      }}
                    >
                      {focusNote ? '编辑' : '+ 添加'}
                    </button>
                  )}
                </span>
              </div>
              {editingNote ? (
                <textarea
                  className="lh-note-textarea"
                  autoFocus
                  placeholder="记录词义、搭配、例句、公式或易错点…（Ctrl+Enter 保存）"
                  value={noteDraft}
                  onChange={(e) => { setNoteDraft(e.target.value) }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault()
                      void saveNodeNote(focusId, noteDraft)
                    } else if (e.key === 'Escape') {
                      e.preventDefault()
                      setEditingNote(false)
                    }
                  }}
                />
              ) : (
                <div
                  className="lh-note-body"
                  title="双击编辑小笔记"
                  onDoubleClick={() => {
                    setNoteDraft(focusNote)
                    setEditingNote(true)
                  }}
                >
                  {focusNote ? focusNote : (
                    <span className="lh-note-empty">暂无小笔记，可由 Gemini 写入或点右上角添加</span>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="lh-body">
            {modeNodes.length === 0 && modeThreads.length === 0 ? (
              <div className="lh-empty">{offline ? '点击上方「重试」或先启动本地桥接服务' : (activeCwd ? '开始第一轮学习后自动记录进度' : '点击右上角「设置」填写学习项目路径 cwd')}</div>
            ) : (
              <LearnGraph
                key={activeGraphId}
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

          {focusId !== null && (
            <div className="lh-evidences">
              <div className="lh-ev-head">
                <span>来源片段 ({evidences.length})</span>
                <span style={{ color: '#6b7280' }}>{focusId}</span>
              </div>
              {evidences.length === 0 ? (
                <div className="lh-ev-empty">暂无来源片段</div>
              ) : evidences.map((ev) => {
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
                            if (!ev.chatId || ev.chatId === 'web-default') {
                              showToast('该片段未记录有效对话 ID')
                              return
                            }
                            const fromChatId = extractChatId(location.pathname)
                            try {
                              sessionStorage.setItem(PENDING_JUMP_KEY, JSON.stringify({
                                chatId: ev.chatId,
                                fromChatId,
                                userSnippet: ev.userSnippet,
                                assistantSnippet: ev.assistantSnippet,
                                ts: Date.now(),
                              }))
                            } catch { /* ignore */ }
                            if (fromChatId === ev.chatId) {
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
    </div>
  )
}
