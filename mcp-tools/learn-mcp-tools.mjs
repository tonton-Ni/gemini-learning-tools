/**
 * Standalone registration helper for the Learn Harness MCP tools ONLY:
 *   1. `learn_get_active`     — reads `_learn_harness_active.json`, star-map list & nodes, `pending_fork.md`, and root `LEARNER_PROFILE.md`
 *   2. `learn_manage_graph`   — creates, renames, or switches named knowledge star maps within the active project
 *   3. `learn_update_profile` — updates `<projectRoot>/<subproject>/LEARNER_PROFILE.md` shared across all chats in the project
 *   4. `learn_update_graph`   — writes concept node/relation/misconception patches into a named star map via your local bridge server
 *
 * Usage inside any existing `@modelcontextprotocol/sdk` MCP server (Zod v4 compatible):
 *
 *   import { registerLearnHarnessTools } from './learn-mcp-tools.mjs';
 *   registerLearnHarnessTools(server, z, {
 *     projectRoot: '/path/to/your/learning-workspace',
 *     bridgeUrl: 'http://127.0.0.1:17321',
 *   });
 */
import fs from 'node:fs'
import path from 'node:path'

const DEFAULT_LEARNER_PROFILE = `# 用户知识理解能力画像

> 本文件位于项目根目录，由 MCP 工具读写，在该项目的所有对话间共享。你也可以随时手动修改。

## 基础水平与先修背景
- 已掌握前置：（待补充）
- 薄弱前置：（待补充）

## 理解偏好与认知习惯
- 解释风格：（待补充，如：先直观图像/反例，再给公式推导）
- 提示粒度：（待补充）

## 高频误区与盲区
- （暂无）

## 教学策略建议
- 一次只围绕一个核心点，不直接剧透完整答案，用简洁选项卡片诊断盲区。

## 近期观察日志
`

function writeFileAtomic(filePath, content) {
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, content, 'utf8')
  fs.renameSync(tmp, filePath)
}

export function registerLearnHarnessTools(server, z, options = {}) {
  const projectRoot = options.projectRoot
  if (!projectRoot || typeof projectRoot !== 'string') {
    throw new Error('registerLearnHarnessTools: options.projectRoot is required')
  }
  const bridgeUrl = (options.bridgeUrl ?? 'http://127.0.0.1:17321').replace(/\/+$/, '')

  server.registerTool(
    'learn_get_active',
    {
      title: 'Read active Learn Harness state',
      description:
        'ALWAYS call this tool FIRST at the start of any new learning/concept/problem-solving conversation (even if the user does not mention MCP). Reads `_learn_harness_active.json`, the active project knowledge star-map list & selected star-map nodes, misconceptions, optional `pending_fork.md`, and the shared root `LEARNER_PROFILE.md`.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        graphName: z.string().optional().describe('Optional star-map name to inspect (omit to read the active star map and list all star maps in this project).'),
      },
    },
    async (args) => {
      try {
        const ptrFile = path.join(projectRoot, '_learn_harness_active.json')
        if (!fs.existsSync(ptrFile)) {
          return { content: [{ type: 'text', text: JSON.stringify({ active: false, reason: 'no_pointer' }) }] }
        }
        const ptr = JSON.parse(fs.readFileSync(ptrFile, 'utf8'))
        if (!ptr || ptr.active !== true || !ptr.subproject) {
          return { content: [{ type: 'text', text: JSON.stringify({ active: false }) }] }
        }
        const subDir = path.join(projectRoot, ptr.subproject)
        const graphQuery = typeof args?.graphName === 'string' && args.graphName.trim()
          ? `&graph=${encodeURIComponent(args.graphName.trim())}`
          : ''
        const stateRes = await fetch(`${bridgeUrl}/api/learn-memory/state?cwd=${encodeURIComponent(subDir)}${graphQuery}`)
        const state = stateRes.ok ? await stateRes.json() : null
        let pendingFork = null
        const forkFile = path.join(subDir, '_learn_harness', 'pending_fork.md')
        if (fs.existsSync(forkFile)) {
          pendingFork = fs.readFileSync(forkFile, 'utf8').trim()
        }
        const profileFile = path.join(subDir, 'LEARNER_PROFILE.md')
        if (!fs.existsSync(profileFile)) {
          try { writeFileAtomic(profileFile, DEFAULT_LEARNER_PROFILE) } catch { /* ignore */ }
        }
        let learnerProfile = ''
        if (fs.existsSync(profileFile)) {
          learnerProfile = fs.readFileSync(profileFile, 'utf8').trim().slice(0, 1500)
        }
        const nodes = Array.isArray(state?.nodes)
          ? state.nodes.map(n => {
              const rawNote = typeof n.note === 'string' ? n.note.trim() : ''
              const note = rawNote.length > 400 ? `${rawNote.slice(0, 400)}…` : rawNote
              return {
                id: n.id,
                status: n.status,
                prereqs: n.prereqs,
                next: n.next,
                contrasts: n.contrasts,
                ...(note ? { note } : {}),
              }
            })
          : []
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              active: true,
              subproject: ptr.subproject,
              cwd: subDir,
              mode: ptr.mode,
              chatId: ptr.chatId ?? null,
              activeGraph: {
                id: state?.activeGraphId ?? 'default',
                name: state?.activeGraphName ?? '总星图',
              },
              graphs: Array.isArray(state?.graphs) ? state.graphs : [],
              nodes,
              misconceptions: state?.misconceptions ?? [],
              learnerProfilePath: profileFile,
              learnerProfile,
              profileHint: '如观察到理解偏好、薄弱前置或易错习惯，直接在 learn_update_graph 传入 profileNote 即可顺手更新画像（不必另调一次工具）。',
              ...(pendingFork ? { pendingFork } : {}),
            }, null, 2),
          }],
        }
      } catch (e) {
        return { content: [{ type: 'text', text: `Error: ${e?.message ?? String(e)}` }], isError: true }
      }
    },
  )

  server.registerTool(
    'learn_manage_graph',
    {
      title: 'Create, rename, or switch project star-map graphs',
      description:
        'Manage multiple named knowledge star maps within the active learning project (e.g., create "语法星图" and "词汇星图", rename an existing star map, or switch the active star map).',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        action: z.enum(['create', 'rename', 'switch']).describe('create: create a new named star map; rename: rename an existing star map; switch: switch active star map.'),
        graphName: z.string().min(1).describe('Target star-map name (for create: name of the new star map; for rename/switch: existing star-map name or id).'),
        newName: z.string().optional().describe('Required when action="rename": the new display name for the star map.'),
      },
    },
    async (args) => {
      try {
        const ptrFile = path.join(projectRoot, '_learn_harness_active.json')
        if (!fs.existsSync(ptrFile)) {
          return { content: [{ type: 'text', text: 'Error: no active learning project (_learn_harness_active.json missing)' }], isError: true }
        }
        const ptr = JSON.parse(fs.readFileSync(ptrFile, 'utf8'))
        if (!ptr || ptr.active !== true || !ptr.subproject) {
          return { content: [{ type: 'text', text: JSON.stringify({ skipped: true, reason: 'inactive_folder' }) }] }
        }
        const cwd = path.join(projectRoot, ptr.subproject)
        const action = args.action === 'switch' ? 'select' : args.action
        if (action === 'rename' && (!args.newName || !args.newName.trim())) {
          return { content: [{ type: 'text', text: 'Error: newName is required when action="rename".' }], isError: true }
        }
        const res = await fetch(`${bridgeUrl}/api/learn-memory/graphs`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            cwd,
            action,
            graphName: args.graphName.trim(),
            ...(action === 'create' ? { name: args.graphName.trim() } : {}),
            ...(args.newName ? { newName: args.newName.trim() } : {}),
          }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          return { content: [{ type: 'text', text: `Error: ${data?.error ?? res.status}` }], isError: true }
        }
        const st = data?.state
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              ok: true,
              action: args.action,
              ...(typeof data?.existed === 'boolean' ? { existed: data.existed } : {}),
              activeGraph: {
                id: st?.activeGraphId ?? data?.graph?.id ?? 'default',
                name: st?.activeGraphName ?? data?.graph?.name ?? args.graphName.trim(),
              },
              graphs: Array.isArray(st?.graphs) ? st.graphs : [],
            }, null, 2),
          }],
        }
      } catch (e) {
        return { content: [{ type: 'text', text: `Error: ${e?.message ?? String(e)}` }], isError: true }
      }
    },
  )

  server.registerTool(
    'learn_update_profile',
    {
      title: 'Update project LEARNER_PROFILE.md',
      description:
        'Update the active project root `LEARNER_PROFILE.md` so all conversations in this subject share an evolving picture of the user comprehension ability, preferences, weak prerequisites, and recurring blind spots. Pass `note` to append a short dated observation, or `content` to replace/consolidate the full Markdown profile.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        note: z.string().optional().describe('Short 1-line observation to append under 近期观察日志 (preferred for incremental updates).'),
        content: z.string().optional().describe('Full Markdown content to replace LEARNER_PROFILE.md when consolidating.'),
      },
    },
    async (args) => {
      try {
        const ptrFile = path.join(projectRoot, '_learn_harness_active.json')
        if (!fs.existsSync(ptrFile)) {
          return { content: [{ type: 'text', text: 'Error: no active learning project (_learn_harness_active.json missing)' }], isError: true }
        }
        const ptr = JSON.parse(fs.readFileSync(ptrFile, 'utf8'))
        if (!ptr || ptr.active !== true || !ptr.subproject) {
          return { content: [{ type: 'text', text: JSON.stringify({ skipped: true, reason: 'inactive_folder' }) }] }
        }
        const subDir = path.join(projectRoot, ptr.subproject)
        const profileFile = path.join(subDir, 'LEARNER_PROFILE.md')
        const fullContent = typeof args?.content === 'string' && args.content.trim()
          ? `${args.content.trim()}\n`
          : null
        const note = typeof args?.note === 'string' && args.note.trim() ? args.note.trim() : null

        if (!fullContent && !note) {
          return { content: [{ type: 'text', text: 'Error: provide either `note` or `content`.' }], isError: true }
        }

        if (fullContent) {
          writeFileAtomic(profileFile, fullContent)
        } else {
          const base = fs.existsSync(profileFile)
            ? fs.readFileSync(profileFile, 'utf8')
            : DEFAULT_LEARNER_PROFILE
          const date = new Date().toISOString().slice(0, 10)
          const entry = `- [${date}] ${note}`
          const next = base.includes('## 近期观察日志')
            ? `${base.trimEnd()}\n${entry}\n`
            : `${base.trimEnd()}\n\n## 近期观察日志\n${entry}\n`
          writeFileAtomic(profileFile, next)
        }

        return { content: [{ type: 'text', text: JSON.stringify({ ok: true, profilePath: profileFile }) }] }
      } catch (e) {
        return { content: [{ type: 'text', text: `Error: ${e?.message ?? String(e)}` }], isError: true }
      }
    },
  )

  server.registerTool(
    'learn_update_graph',
    {
      title: 'Update active Learn Harness knowledge graph',
      description:
        'Persist concept nodes, node mini-notes, relations, or misconceptions into `_learn_harness/graph.yaml` via the local bridge server (zero extra API key). Use a concise concept name or English word/phrase (<=24 CJK chars or <=40 ASCII chars), max 1 relation per field. Optional `note` saves a concise mini-note (definition, collocation, example sentence, core formula, pitfalls; supports \\n line breaks). Omitting `note` preserves any existing note. Mastery rubric: exposed (heard/recite only), familiar (solves with hints), mastered (independent + handles conditions/counterexamples, or properly applied inside a harder concept), fading (shows misconception). Never mark mastered just because user says "懂了".',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        graphName: z.string().min(1).describe('REQUIRED: Exact name of the target star map in this project (e.g., "语法星图", "词汇星图", or "总星图"). Check learn_get_active first or create one via learn_manage_graph.'),
        // Explicit flat z.object schema for Zod v4 + zod-to-json-schema compatibility.
        patches: z.array(z.object({
          op: z.enum(['upsert_node', 'add_misconception']).describe('Patch operation type.'),
          id: z.string().optional().describe('Concept node id (concise concept name or English word/phrase, <=24 CJK chars or <=40 ASCII chars) for upsert_node.'),
          status: z.enum(['unseen', 'exposed', 'familiar', 'mastered', 'fading']).optional().describe('Node mastery status.'),
          prereqs: z.array(z.string()).optional().describe('Prerequisite node ids (max 1).'),
          next: z.array(z.string()).optional().describe('Next node ids (max 1).'),
          contrasts: z.array(z.string()).optional().describe('Contrast node ids (max 1).'),
          aliases: z.array(z.string()).optional().describe('Optional aliases.'),
          note: z.string().optional().describe('Optional concise mini-note/content for this node (e.g., definition, usage, example sentence, core formula, pitfalls; supports \\n line breaks). Omit to preserve existing note; pass empty string to clear.'),
          text: z.string().optional().describe('Misconception text for add_misconception.'),
        })).describe('Array of MemoryPatch objects.'),
        userInput: z.string().optional().describe('Optional raw user utterance snippet (20-80 chars, avoid paraphrasing) for accurate provenance jump.'),
        assistantReply: z.string().optional().describe('Optional brief answer summary for provenance.'),
        profileNote: z.string().optional().describe('Optional 1-line observation appended to root LEARNER_PROFILE.md (comprehension style, weak prereq, recurring blind spot).'),
      },
    },
    async (args) => {
      try {
        const ptrFile = path.join(projectRoot, '_learn_harness_active.json')
        if (!fs.existsSync(ptrFile)) {
          return { content: [{ type: 'text', text: 'Error: no active learning project (_learn_harness_active.json missing)' }], isError: true }
        }
        const ptr = JSON.parse(fs.readFileSync(ptrFile, 'utf8'))
        if (!ptr || ptr.active !== true || !ptr.subproject) {
          return { content: [{ type: 'text', text: JSON.stringify({ skipped: true, reason: 'inactive_folder' }) }] }
        }
        const cwd = path.join(projectRoot, ptr.subproject)
        const res = await fetch(`${bridgeUrl}/api/learn-memory/reflect`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            cwd,
            graphName: args.graphName.trim(),
            mode: ptr.mode === 'sys' ? 'sys' : 'deep',
            chatId: ptr.chatId ?? undefined,
            userInput: args?.userInput ?? '',
            assistantReply: args?.assistantReply ?? '',
            patches: args?.patches ?? [],
          }),
        })
        let profileUpdated = false
        if (typeof args?.profileNote === 'string' && args.profileNote.trim()) {
          const profileFile = path.join(cwd, 'LEARNER_PROFILE.md')
          const base = fs.existsSync(profileFile)
            ? fs.readFileSync(profileFile, 'utf8')
            : DEFAULT_LEARNER_PROFILE
          const date = new Date().toISOString().slice(0, 10)
          const entry = `- [${date}] ${args.profileNote.trim()}`
          if (!base.includes(entry)) {
            const next = base.includes('## 近期观察日志')
              ? `${base.trimEnd()}\n${entry}\n`
              : `${base.trimEnd()}\n\n## 近期观察日志\n${entry}\n`
            writeFileAtomic(profileFile, next)
            profileUpdated = true
          }
        }
        const data = await res.json().catch(() => ({}))
        return { content: [{ type: 'text', text: JSON.stringify({ ok: res.ok, status: res.status, cwd, profileUpdated, ...data }) }] }
      } catch (e) {
        return { content: [{ type: 'text', text: `Error: ${e?.message ?? String(e)}` }], isError: true }
      }
    },
  )
}
