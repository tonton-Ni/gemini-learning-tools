# Gemini Learn Bridge (`gemini-learning-tools` v4.0.0)

> A **zero-injection** Chrome Manifest V3 extension + four minimal MCP tools that turn `gemini.google.com` into a local-first learning workspace using your existing Gemini web quota.
>
> 一个**零提示词注入**的 Chrome MV3 扩展 + 4 个极简 MCP 工具，直接复用你已有的 **Gemini 网页端额度**，把网页聊天变成带多知识星图、学习画像与实时工具过程的本地学习工作台。

- **GitHub**: https://github.com/tonton-Ni/gemini-learning-tools
- **License**: [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)

---

## ✨ What's New in v4.0.0 / v4.0.0 更新亮点

See [CHANGELOG.md](CHANGELOG.md) for the full changelog.
完整更新日志见 [CHANGELOG.md](CHANGELOG.md)。

- **Node mini-notes (`note`) end-to-end** (`src/drawer/DrawerApp.tsx`, `src/drawer/drawer.css`, `mcp-tools/learn-mcp-tools.mjs`) — adds a fixed-height (`96px`) scrollable mini-note panel directly below the selected node bar, with inline editing (`Ctrl+Enter` to save) and MCP read/write support via `learn_get_active` / `learn_update_graph`.
  **节点小笔记（`note`）全链路**（`src/drawer/DrawerApp.tsx`、`src/drawer/drawer.css`、`mcp-tools/learn-mcp-tools.mjs`）——在抽屉选中节点栏下方新增固定高度 `96px` 可滚动小笔记区，支持双击/按钮编辑（`Ctrl+Enter` 保存）以及通过 `learn_get_active` / `learn_update_graph` 读写。
- **Batch adaptive quiz cards & per-response unified submit** (`src/askCard.ts`, `src/adapter.ts`, `src/content.ts`) — supports single, batch `{instruction, questions}`, and top-level JSON array quizzes in compact cards, measures real text pixel width via Canvas `measureText` to auto-select `1×4` / `1×3` / `2+2` / `2+1` / `3+2` / `1col` layouts (with `@container` fallbacks), and uses pre-select + per-card `提交` / `修改` that sends once all cards in a reply are submitted.
  **批量自适应问答卡片与同回答统一提交**（`src/askCard.ts`、`src/adapter.ts`、`src/content.ts`）——支持单题、批量对象与顶层 JSON 数组紧凑单框渲染，使用 Canvas `measureText` 实测宽度自动排布 `1×4` / `1×3` / `2+2` / `2+1` / `3+2` / `1col`（附 `@container` 窄屏降列），全卡支持预选 + 各自「提交」/「修改」，本回答全部提交后自动汇总发送。
- **Strict non-learning folder isolation & hidden Turn-1 hint** (`src/promptInject.ts`, `src/sidebarFolders.ts`, `src/background.ts`, `src/content.ts`, `src/jumpToEvidence.ts`) — prevents `Deep / Sys` from leaking into non-learning folder new chats, and prepends a DOM-hidden, provenance-stripped first-turn MCP/Skill reminder only on blank learning-graph chats.
  **普通分类严格隔离与学习首轮隐藏引导**（`src/promptInject.ts`、`src/sidebarFolders.ts`、`src/background.ts`、`src/content.ts`、`src/jumpToEvidence.ts`）——杜绝 `Deep / Sys` 串入普通分类新建对话，并在学习星图空白首轮静默附带页面隐藏且溯源自动剥离的 MCP/Skill 引导。
- **Flicker-free MCP timeline & Turn-1 alignment** (`src/mcpActivity.ts`, `src/content.ts`) — mounts `#lh-mcp-timeline` outside Angular's live streaming `.markdown-main-panel`, pauses non-essential DOM upgrades while streaming, and caches column insets (`24px` default fallback) to align brand-new Turn-1 calls before text renders.
  **MCP 时间线防流式闪烁与首轮对齐**（`src/mcpActivity.ts`、`src/content.ts`）——将时间线挂载点外移脱离 Angular 流式重绘区、流式期间暂停非必要扫描，并缓存列内边距（默认 `24px` 回退）解决新建首轮未出字时的错位。
- **Expanded MCP node ID limits** (`mcp-tools/learn-mcp-tools.mjs`) — allows up to 24 CJK chars or 40 ASCII chars for English words and phrases.
  **放宽 MCP 节点命名上限**（`mcp-tools/learn-mcp-tools.mjs`）——支持最多 24 中文字或 40 英文字符，更好适配英文词汇与短语星图。

---

## Core Features / 核心特性

- **Zero prompt injection & zero extra API keys** — never mutates user input text or triggers web safety refusals; reuses your existing Gemini web quota.
  **零提示词注入、零额外 API Key**——不改写用户输入、不触发安全拒答，直接复用现有 Gemini 网页端额度。
- **Shared per-project `LEARNER_PROFILE.md`** — every conversation in the same subject shares comprehension level, preferences, weak prerequisites, and dated observations.
  **同项目共享 `LEARNER_PROFILE.md`**——同一学科下所有对话共享基础水平、理解偏好、薄弱前置与近期观察日志。
- **Built-in `chem` SVG molecular renderer** (`src/chemRenderer.ts`) — replaces Gemini `<code-block>` wrappers with textbook-style dark SVG cards.
  **内置化学结构式 SVG 渲染器**（`src/chemRenderer.ts`）——整块替换代码块，输出教材级暗黑 SVG 分子结构卡片。
- **Adaptive batch quiz cards** (`src/askCard.ts`) — compact single/multi-question cards with shared instruction headers, pixel-width auto grids (`1×4` / `1×3` / `2+2` / `2+1` / `1col`), pre-select + per-card `提交` / `我明白，跳过`, and automatic unified send once all cards in a reply are submitted.
  **自适应批量提问卡片**（`src/askCard.ts`）——紧凑单题/多题卡片支持共同说明栏、实测宽度自动排布（`1×4` / `1×3` / `2+2` / `2+1` / `1col`）、预选与各自「提交」/「我明白，跳过」，本轮全部提交后自动汇总发送。
- **Node mini-notes (`note`)** (`src/drawer/DrawerApp.tsx`, `src/drawer/drawer.css`) — fixed-height (`96px`) scrollable mini-note area per knowledge node, editable inline or updated via MCP.
  **节点小笔记（`note`）**（`src/drawer/DrawerApp.tsx`、`src/drawer/drawer.css`）——每个知识节点配备固定高度 `96px` 可滚动小笔记区，支持抽屉内手动编辑与 MCP 同步写入。
- **Borderless Shadow DOM right drawer** — pushes page width cleanly (no Chrome Side Panel border), draggable `280–560px`, toggled by **`Left Alt`** / `Alt+G` / `Esc`.
  **无边框 Shadow DOM 右侧抽屉**——默认推开压缩主对话宽度，支持 `280–560px` 拖拽调宽，**`Left Alt`** / `Alt+G` / `Esc` 快捷收放。
- **Left-sidebar conversation folders** — native `36px` / `14px` pill rows, `enableLearn` toggle, per-folder `+` new chat with locked `Deep / Sys` mode, and JSON backup import/export.
  **左侧栏对话分类**——对齐原生 `36px` / `14px` 圆角胶囊，支持分类级关闭学习节点、分类内 `+` 新建并锁定 `Deep / Sys` 模式以及 JSON 导入导出。
- **Node provenance & Context Fork** — inspect source snippets for any graph node, jump smoothly to the exact bubble, or fork context via `pending_fork.md`.
  **节点溯源与片段继承**——查看任意节点的历史来源片段、平滑滚动定位到原气泡，或通过 `pending_fork.md` 继承片段开新对话。

---

## Architecture / 架构

```text
gemini.google.com (Chrome MV3 extension v4.0.0)
  ├── Zero text modification in chat input / bubbles
  ├── Renders ask cards (+ skip), chem SVG, math copy, `考考我`, live MCP timeline
  ├── Writes local pointer: <workspaceRoot>/_learn_harness_active.json
  ├── Writes optional fork fragment: <subproject>/_learn_harness/pending_fork.md
  └── Talks to local HTTP bridge (http://127.0.0.1:17321/api/learn-memory/*)

Your existing MCP server (+ 4 tools from mcp-tools/learn-mcp-tools.mjs)
  ├── learn_get_active     ── reads active pointer, star-map list/nodes, misconceptions, pending_fork.md, LEARNER_PROFILE.md
  ├── learn_manage_graph   ── creates, renames, or switches named star maps within the active project
  ├── learn_update_profile ── appends/updates shared <subproject>/LEARNER_PROFILE.md
  └── learn_update_graph   ── posts structured patches to a named star map via local bridge (zero extra LLM API key)
```

---

## Quick Start / 快速开始

### 1. Build the Chrome extension / 构建 Chrome 扩展

```bash
npm install
npm run typecheck
npm run build
```

Open `chrome://extensions/`, enable **Developer mode**, click **Load unpacked**, and select `dist/`.
打开 `chrome://extensions/`，开启「开发者模式」，点击「加载已解压的扩展程序」并选择生成的 `dist/` 目录。

### 2. Add the 4 MCP tools / 接入 4 个 MCP 工具

Copy [mcp-tools/learn-mcp-tools.mjs](mcp-tools/learn-mcp-tools.mjs) into your existing `@modelcontextprotocol/sdk` MCP server (Zod v4 compatible):
将 [mcp-tools/learn-mcp-tools.mjs](mcp-tools/learn-mcp-tools.mjs) 复制到你现有的 `@modelcontextprotocol/sdk` MCP 服务中（兼容 Zod v4）：

```js
import { registerLearnHarnessTools } from './learn-mcp-tools.mjs'

registerLearnHarnessTools(server, z, {
  projectRoot: '/path/to/your/learning-workspace',
  bridgeUrl: 'http://127.0.0.1:17321',
})
```

Restart your MCP server and reconnect it inside Gemini web settings.
重启你的 MCP 服务，并在 Gemini 网页端设置中刷新/重连一次连接器。

### 3. Recommended 3-layer setup / 推荐三层配置

Keep **Saved Info** short as a router, and split teaching rules into focused single-purpose Skills (`learn-tutor`, `learn-quiz`, `learn-graph`, `gemini-chem`, `learn-canvas`).
在「已保存信息」中只放简短总路由，把教学规则拆分为 5 个单职责 Skill（`learn-tutor`、`learn-quiz`、`learn-graph`、`gemini-chem`、`learn-canvas`）。

```text
我用本地 MCP（learn_get_active / learn_manage_graph / learn_update_graph / learn_update_profile）记录各科进度。讨论学习问题时先读取当前状态、模式（deep 或 sys）与已有星图列表；若 active 为 false 按普通闲聊处理。辅导节奏按 learn-tutor，出题按 learn-quiz，图谱与画像按 learn-graph，讲化学结构时用 gemini-chem，需要写内嵌交互 Canvas/SVG/HTML 演示时按 learn-canvas。
```

---

## Privacy & Scope / 隐私与范围

This repository intentionally contains **only** the Chrome MV3 extension (`src/`, `manifest.json`, `scripts/build.mjs`) and the standalone 4-tool MCP helper (`mcp-tools/learn-mcp-tools.mjs`).
本仓库仅包含 Chrome MV3 扩展源码与独立的 4 工具 MCP 注册片段。

No personal data, API keys, credentials, or unrelated MCP tools are included.
不包含任何个人路径、API Key、凭据或无关 MCP 工具。

## License / 许可协议

[MIT + NO CLAUDE License (MITNC-1.0)](LICENSE) (`SPDX-License-Identifier: LicenseRef-MITNC-1.0`) — permissive MIT-style terms for everyone except Anthropic, its affiliates, employees acting on its behalf, and Claude-related systems.
[MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)（`LicenseRef-MITNC-1.0`）——对除 Anthropic、其关联方、代表其行事的人员及 Claude 相关系统外的所有人保持 MIT 式宽松授权。
