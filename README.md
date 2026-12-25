# Gemini Learn Bridge

A **zero-injection** Chrome Manifest V3 extension + two minimal MCP tools that turn `gemini.google.com` into a local-first learning workspace with:

- **Left-sidebar conversation folders** (create, rename, delete, collapse, hide categorized chats, sort newest-first, auto-fold beyond 6 items, hover remove button, JSON backup export/import)
- **Per-folder `enableLearn` toggle** (plain chat folders stay completely isolated from learning state & graphs)
- **Direct `+` new-chat button per folder** (delayed `/app → /app/<chatId>` auto-assignment with anti-misbind protection)
- **Per-conversation locked `Deep / Sys` mode** (single pill next to the composer toolbar on blank chats; locks permanently on the first message)
- **Borderless in-page Shadow DOM right drawer** (pushes page width cleanly without Chrome Side Panel's outer border, draggable `280–560px`, lazy-mounted React + Canvas 2D graph, **`Left Alt`** / `Alt+G` / `Esc` toggle)
- **Node provenance & Context Fork** (click any graph node to browse source snippets and fork a fragment into a new chat via local `pending_fork.md`)
- **Zero prompt injection & zero extra API keys** (all state flows through `_learn_harness_active.json` + two MCP tools called directly by Gemini)

## Architecture

```text
gemini.google.com (Chrome MV3 extension)
  ├── Zero text modification in chat input / bubbles
  ├── Writes local pointer: <workspaceRoot>/_learn_harness_active.json
  ├── Writes optional fork fragment: <subproject>/_learn_harness/pending_fork.md
  └── Talks to local HTTP bridge (http://127.0.0.1:17321/api/learn-memory/*)

Your existing MCP server (+ 2 tools from mcp-tools/learn-mcp-tools.mjs)
  ├── learn_get_active    ── reads active pointer, graph nodes, misconceptions, pending_fork.md
  └── learn_update_graph  ── posts structured patches to local bridge (zero extra LLM API key)
```

## Quick Start

### 1. Build the Chrome extension

```bash
npm install
npm run typecheck
npm run build
```

Then in Chrome:
1. Open `chrome://extensions/`
2. Enable **Developer mode**
3. Click **Load unpacked** and select the generated `dist/` folder

### 2. Add the 2 MCP tools to your local MCP server

Copy [mcp-tools/learn-mcp-tools.mjs](mcp-tools/learn-mcp-tools.mjs) into your existing `@modelcontextprotocol/sdk` MCP server (Zod v4 compatible) and register **only** these two tools:

```js
import { registerLearnHarnessTools } from './learn-mcp-tools.mjs'

registerLearnHarnessTools(server, z, {
  projectRoot: '/path/to/your/learning-workspace', // parent folder of your subject subprojects
  bridgeUrl: 'http://127.0.0.1:17321',
})
```

Restart your MCP server, then reconnect/refresh the MCP app inside Gemini web settings so Gemini discovers `learn_get_active` and `learn_update_graph`.

### 3. Add a short note in Gemini "Saved Info" (optional)

Gemini accepts a concise natural-language note better than long system rules:

```text
我用本地工具 learn_get_active 和 learn_update_graph 记录各科学习进度。讨论学习问题时请先读取当前学科、模式（deep 或 sys）和已有节点，在有新知识点或误区时把简短核心概念（2-8个中文字）同步回去；如果是普通闲聊（active 为 false）就不用记录。
```

## Usage

- **Toggle right drawer**: Tap **Left `Alt`** (or press `Alt+G`, click the thin right-edge handle, or click the extension icon). Press `Esc` to close.
- **Create a subject folder**: Click **`＋`** in the left sidebar's `学习分类` header, keep `启用学习节点与图谱` checked, and bind a local subproject path (e.g. `D:\learning\01-math`).
- **Start a new chat inside a folder**: Click the **`+`** button on that folder row. Choose **`Deep`** or **`Sys`** on the right side of the blank composer — the mode locks permanently after your first message.
- **Plain chat folder**: Uncheck `启用学习节点与图谱` when creating/editing a folder (e.g. casual chat). The drawer auto-collapses and writes `{ "active": false }`.
- **Node provenance & fork**: Click any node in the Canvas graph to inspect its `来源片段` and click **`继承此片段开新对话`** to hand off context via `pending_fork.md`.
- **Mastery colors**:
  - Orange: `exposed`
  - Blue: `familiar`
  - Green: `mastered`
  - Red: `fading`

## Local HTTP Bridge API

The extension expects a local server at `http://127.0.0.1:17321` (configurable in the drawer's `设置` panel) serving `/api/learn-memory/*`:

| Endpoint | Purpose |
| --- | --- |
| `GET /state?cwd=...` | Read current graph nodes, threads, misconceptions, recent patches, active challenge |
| `POST /sync-active` | Atomically update `<workspaceRoot>/_learn_harness_active.json` |
| `POST /reflect` | Archive turn and apply validated `patches` (or skip with `skipReflect: true`) |
| `POST /status` | Manually update a node's 4-color mastery status |
| `POST /undo` | Undo the most recent memory patch |
| `POST /challenge` | Start / drill / return / settle a `Sys` challenge subgraph |
| `GET /node-evidences` | List source conversation snippets for a graph node |
| `POST /fork-context` | Write `<cwd>/_learn_harness/pending_fork.md` and return preview |
| `DELETE /pending-fork` | Clear `pending_fork.md` when cancelling a fork |
| `GET / POST /folders` | Optional local backup sync for `folders.json` |

## Privacy & Scope

This repository intentionally contains **only**:
- the Chrome MV3 extension (`src/`, `manifest.json`, `scripts/build.mjs`), and
- the standalone 2-tool MCP helper (`mcp-tools/learn-mcp-tools.mjs`).

No personal data, API keys, credentials, or unrelated MCP tools are included.

## License

[MIT + NO CLAUDE License (MITNC-1.0)](LICENSE) (`SPDX-License-Identifier: LicenseRef-MITNC-1.0`) — permissive MIT-style terms for everyone except Anthropic, its affiliates, employees acting on its behalf, and Claude-related systems. *(Note: source-available rather than OSI-approved open source.)*
