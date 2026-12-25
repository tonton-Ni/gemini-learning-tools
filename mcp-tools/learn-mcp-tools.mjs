/**
 * Standalone registration helper for the two Learn Harness MCP tools ONLY:
 *   1. `learn_get_active`   — reads `<projectRoot>/_learn_harness_active.json` + graph state + pending_fork.md
 *   2. `learn_update_graph` — writes concept node/relation/misconception patches via your local bridge server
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
        'Read the active learning project pointer (`_learn_harness_active.json`), current knowledge graph summary, misconceptions, and optional `pending_fork.md` fragment for the conversation currently open in Gemini web.',
      inputSchema: {},
    },
    async () => {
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
        const stateRes = await fetch(`${bridgeUrl}/api/learn-memory/state?cwd=${encodeURIComponent(subDir)}`)
        const state = stateRes.ok ? await stateRes.json() : null
        let pendingFork = null
        const forkFile = path.join(subDir, '_learn_harness', 'pending_fork.md')
        if (fs.existsSync(forkFile)) {
          pendingFork = fs.readFileSync(forkFile, 'utf8').trim()
        }
        const nodes = Array.isArray(state?.nodes)
          ? state.nodes.map(n => ({ id: n.id, status: n.status, prereqs: n.prereqs, next: n.next, contrasts: n.contrasts }))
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
              nodes,
              misconceptions: state?.misconceptions ?? [],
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
    'learn_update_graph',
    {
      title: 'Update active Learn Harness knowledge graph',
      description:
        'Persist concept nodes, relations, or misconceptions directly into the active learning project (`_learn_harness/graph.yaml`) through the local bridge server with zero extra API keys. Use short core concept nouns (max 1 relation per field).',
      inputSchema: {
        // Explicit flat z.object schema for Zod v4 + zod-to-json-schema compatibility.
        patches: z.array(z.object({
          op: z.enum(['upsert_node', 'add_misconception']).describe('Patch operation type.'),
          id: z.string().optional().describe('Concept node id (2-8 char concise noun) for upsert_node.'),
          status: z.enum(['unseen', 'exposed', 'familiar', 'mastered', 'fading']).optional().describe('Node mastery status.'),
          prereqs: z.array(z.string()).optional().describe('Prerequisite node ids (max 1).'),
          next: z.array(z.string()).optional().describe('Next node ids (max 1).'),
          contrasts: z.array(z.string()).optional().describe('Contrast node ids (max 1).'),
          aliases: z.array(z.string()).optional().describe('Optional aliases.'),
          text: z.string().optional().describe('Misconception text for add_misconception.'),
        })).describe('Array of MemoryPatch objects.'),
        userInput: z.string().optional().describe('Optional brief user question for provenance.'),
        assistantReply: z.string().optional().describe('Optional brief answer summary for provenance.'),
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
            mode: ptr.mode === 'sys' ? 'sys' : 'deep',
            chatId: ptr.chatId ?? undefined,
            userInput: args?.userInput ?? '',
            assistantReply: args?.assistantReply ?? '',
            patches: args?.patches ?? [],
          }),
        })
        const data = await res.json().catch(() => ({}))
        return { content: [{ type: 'text', text: JSON.stringify({ ok: res.ok, status: res.status, cwd, ...data }) }] }
      } catch (e) {
        return { content: [{ type: 'text', text: `Error: ${e?.message ?? String(e)}` }], isError: true }
      }
    },
  )
}
