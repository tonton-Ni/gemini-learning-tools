# Gemini Learn Bridge (`gemini-learning-tools` v3.0.0)

> 零提示词注入、零额外 API Key，直接复用 **Gemini 网页端额度** 的 Chrome MV3 学习增强扩展 + 极简 MCP 工具。

A **zero-injection** Chrome Manifest V3 extension + three minimal MCP tools that turn `gemini.google.com` into a local-first learning workspace — leveraging your existing Gemini web quota with no extra LLM API billing.

## ✨ What's New in v3.0.0

See [CHANGELOG.md](CHANGELOG.md) for full details (中文三版说明):

- **Live MCP tool-call timeline** (`src/mcpActivity.ts`) — collapsible in-chat card showing active tool calls, summaries, output metadata, and durations
- **MCP `annotations`** (`mcp-tools/learn-mcp-tools.mjs`) — `readOnlyHint: true` on `learn_get_active` and `destructiveHint: false` on write tools
- **Smarter `考考我` pill** — appears inline right after Gemini's native `👍 👎 🔄 ⧉ ⋯` action bar, only inside learning-folder chats and only after streaming finishes; references the modular `learn-quiz` Skill
- **True inline math click-to-copy** — long inline equations never get covered by a floating button; click directly to copy LaTeX
- **Resilient folder & drawer state** — atomic `UPDATE_CHAT_TITLES` backfill (fixes `"Google Gemini"` titles & lost assignments), per-tab `CHAT_SWITCHED` ground-truth sync, fit-to-view double-click, `DrawerErrorBoundary`, `safeSendMessage()` hot-reload safety, and blank homepage isolation
- **Red mastery label updated** — `存在误区` (previously `可能快忘记`)

## ✨ Highlights from v2.0.0

- **Shared per-project `LEARNER_PROFILE.md`** via `learn_get_active` & new `learn_update_profile` MCP tool (keeps user comprehension level, preferences, and weak prerequisites shared across every chat in a subject)
- **Built-in `chem` SVG molecular renderer** (`src/chemRenderer.ts`) — replaces Gemini `<code-block>` wrappers with textbook-style dark SVG cards
- **Hover-to-copy LaTeX math** (`src/mathCopy.ts`) — highlights the widest block formula container in soft blue with an inner right-aligned `复制公式` pill
- **Upgraded ask cards & on-demand quizzing** — vertical `A/B/C/D` cards replacing outer `<code-block>` chrome, **`我明白，跳过`** button, and a subtle **`考考我`** pill on the latest completed reply
- **Native-feeling borderless sidebar folders** — full-width `36px` / `14px` pill rows matching Gemini Web, instant SPA switching (zero full-page reloads), 0ms active highlight sync, and race-free auto-assignment
- **Exact turn jump & highlight** (`src/jumpToEvidence.ts`) — clicking `跳转原对话` smoothly scrolls to and flashes the matching message bubble
- **Cleaner `Deep / Sys` scoping** — only appears on blank `/app` chats started from a learning folder `+` or a context fork (never on `/skills`, `/gems`, or plain chats)
- **Gray placeholder node selection fix** & **codebase cleanup** (removed legacy `src/sidepanel/`, dead `BEFORE_TURN`/`LOOKUP` handlers, extracted `sidebarFolders.css` and `jumpToEvidence.ts`)

## Core Features

- **Left-sidebar conversation folders** (create, rename, delete, collapse, hide categorized chats, sort newest-first, auto-fold beyond 6 items, hover remove button, JSON backup export/import)
- **Per-folder `enableLearn` toggle** (plain chat folders stay completely isolated from learning state & graphs)
- **Direct `+` new-chat button per folder** (delayed `/app → /app/<chatId>` auto-assignment with serial write lock & anti-misbind protection)
- **Per-conversation locked `Deep / Sys` mode** (single pill on learning blank chats; locks permanently on the first message)
- **Borderless in-page Shadow DOM right drawer** (pushes page width cleanly without Chrome Side Panel's outer border, draggable `280–560px`, lazy-mounted React + Canvas 2D graph, **`Left Alt`** / `Alt+G` / `Esc` toggle)
- **Node provenance & Context Fork** (click any graph node to inspect source snippets, jump to the exact bubble, or fork context via `pending_fork.md`)
- **Zero prompt injection & zero extra API keys** (all state flows through `_learn_harness_active.json`, `LEARNER_PROFILE.md`, and 3 lightweight MCP tools)

## Architecture

```text
gemini.google.com (Chrome MV3 extension v3.0.0)
  ├── Zero text modification in chat input / bubbles
  ├── Renders ask cards (+ skip), chem SVG structures, hover-to-copy LaTeX, `考考我` pill
  ├── Writes local pointer: <workspaceRoot>/_learn_harness_active.json
  ├── Writes optional fork fragment: <subproject>/_learn_harness/pending_fork.md
  └── Talks to local HTTP bridge (http://127.0.0.1:17321/api/learn-memory/*)

Your existing MCP server (+ 3 tools from mcp-tools/learn-mcp-tools.mjs)
  ├── learn_get_active     ── reads active pointer, graph nodes, misconceptions, pending_fork.md, LEARNER_PROFILE.md
  ├── learn_update_profile ── appends/updates shared <subproject>/LEARNER_PROFILE.md
  └── learn_update_graph   ── posts structured patches to local bridge (zero extra LLM API key)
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

### 2. Add the Learn Harness MCP tools to your local MCP server

Copy [mcp-tools/learn-mcp-tools.mjs](mcp-tools/learn-mcp-tools.mjs) into your existing `@modelcontextprotocol/sdk` MCP server (Zod v4 compatible):

```js
import { registerLearnHarnessTools } from './learn-mcp-tools.mjs'

registerLearnHarnessTools(server, z, {
  projectRoot: '/path/to/your/learning-workspace', // parent folder of your subject subprojects
  bridgeUrl: 'http://127.0.0.1:17321',
})
```

Restart your MCP server, then reconnect/refresh the MCP app inside Gemini web settings so Gemini discovers `learn_get_active`, `learn_update_profile`, and `learn_update_graph`.

### 3. Recommended 3-layer Gemini setup (Saved Info + Skill + MCP)

**Saved Info (keep short):**
```text
我使用本地 MCP 的 learn_get_active、learn_update_profile 和 learn_update_graph 记录各科学习进度。开始学习、概念或解题对话时先调用 learn_get_active 读取当前学科、模式（deep 或 sys）和 LEARNER_PROFILE.md；若 active 为 false，按普通闲聊处理。
```

**Skill (Socratic tutoring & quiz cadence):**
- Diagnose the stuck point before giving hints; don't dump full answers immediately.
- Don't quiz on every turn — wait until a learning stage ends or when the user clicks **`考考我`**.
- Ask 1 core question at a time via a JSON code block: `{"question":"...","options":["...","..."]}` (renders as vertical `A/B/C/D` card with **`我明白，跳过`**).
- Apply strict mastery grading (`exposed` / `familiar` / `mastered` / `fading`) and log recurring learning preferences/blind spots via `learn_update_profile`.

## Usage

- **Toggle right drawer**: Tap **Left `Alt`** (or press `Alt+G`, click the thin right-edge handle, or click the extension icon). Press `Esc` to close.
- **Create a subject folder**: Click **`＋`** in the left sidebar's `学习分类` header, keep `启用学习节点与图谱` checked, and bind a local subproject path.
- **Start a new chat inside a folder**: Click the **`+`** button on that folder row. Choose **`Deep`** or **`Sys`** on the right side of the blank composer — the mode locks permanently after your first message.
- **Copy LaTeX formulas**: Hover over any inline or block math formula and click **`复制公式`** inside the blue-highlighted box.
- **Render chemical structures**: Output a ```` ```chem ```` JSON block (`atoms` / `bonds` / `hideCarbon` / `charge` / `wedge` / `hashed`) to render a dark SVG card.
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
- the standalone Learn Harness MCP helper (`mcp-tools/learn-mcp-tools.mjs`).

No personal data, API keys, credentials, or unrelated MCP tools are included.

## License

[MIT + NO CLAUDE License (MITNC-1.0)](LICENSE) (`SPDX-License-Identifier: LicenseRef-MITNC-1.0`) — permissive MIT-style terms for everyone except Anthropic, its affiliates, employees acting on its behalf, and Claude-related systems. *(Note: source-available rather than OSI-approved open source.)*
