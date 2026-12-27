# Gemini Learn Bridge (`gemini-learning-tools` v3.0.0)

> A **zero-injection** Chrome Manifest V3 extension + three minimal MCP tools that turn `gemini.google.com` into a local-first learning workspace using your existing Gemini web quota.
>
> 一个**零提示词注入**的 Chrome MV3 扩展 + 3 个极简 MCP 工具，直接复用你已有的 **Gemini 网页端额度**，把网页聊天变成带知识星图、学习画像与实时工具过程的本地学习工作台。

- **GitHub**: https://github.com/tonton-Ni/gemini-learning-tools
- **License**: [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)

---

## ✨ What's New in v3.0.0 / v3.0.0 更新亮点

See [CHANGELOG.md](CHANGELOG.md) for the full changelog.
完整更新日志见 [CHANGELOG.md](CHANGELOG.md)。

- **Live MCP tool-call timeline** (`src/mcpActivity.ts`) — shows active tool names, summaries, output metadata, and durations right in the chat flow.
  **实时 MCP 工具调用时间线**（`src/mcpActivity.ts`）——在对话流中直接展示正在调用的工具名、参数摘要、输出元数据与耗时。
- **MCP `annotations`** (`mcp-tools/learn-mcp-tools.mjs`) — marks `learn_get_active` as `readOnlyHint: true` and write tools as `destructiveHint: false`.
  **MCP `annotations` 权限声明**（`mcp-tools/learn-mcp-tools.mjs`）——将 `learn_get_active` 标为只读、写入工具标为非破坏性，帮助减少重复确认弹窗。
- **Smarter `考考我` quiz pill** — appears only in learning-folder chats, after streaming ends, right beside Gemini's native action bar, invoking the `learn-quiz` Skill.
  **更克制的「考考我」按钮**——仅在学习分类对话输出完成后紧贴原生操作栏右侧出现，直接联动 `learn-quiz` Skill。
- **True inline math click-to-copy** — long inline equations stay clean without overlapping buttons; click directly to copy LaTeX.
  **行内长公式单击直复制**——长行内公式不再出现遮挡文字的按钮，悬浮淡蓝高亮后单击即可复制 LaTeX。
- **Resilient folders & drawer** — atomic `UPDATE_CHAT_TITLES` backfill, per-tab `CHAT_SWITCHED` sync, fit-to-view double-click, `DrawerErrorBoundary`, and `safeSendMessage()` hot-reload safety.
  **更稳定的分类与抽屉**——原子标题回填、按标签页真值同步、双击自动居中、错误边界保护与热重载防报错。
- **Red mastery label updated** — changed from `可能快忘记` to `存在误区`.
  **红色掌握度文案更新**——由 `可能快忘记` 调整为 `存在误区`。

---

## Core Features / 核心特性

- **Zero prompt injection & zero extra API keys** — never mutates user input text or triggers web safety refusals; reuses your existing Gemini web quota.
  **零提示词注入、零额外 API Key**——不改写用户输入、不触发安全拒答，直接复用现有 Gemini 网页端额度。
- **Shared per-project `LEARNER_PROFILE.md`** — every conversation in the same subject shares comprehension level, preferences, weak prerequisites, and dated observations.
  **同项目共享 `LEARNER_PROFILE.md`**——同一学科下所有对话共享基础水平、理解偏好、薄弱前置与近期观察日志。
- **Built-in `chem` SVG molecular renderer** (`src/chemRenderer.ts`) — replaces Gemini `<code-block>` wrappers with textbook-style dark SVG cards.
  **内置化学结构式 SVG 渲染器**（`src/chemRenderer.ts`）——整块替换代码块，输出教材级暗黑 SVG 分子结构卡片。
- **Vertical `A/B/C/D` ask cards** — clean dark option cards with **`我明白，跳过`** (no ugly `JSON / Tree / Copy` chrome).
  **竖排 `A/B/C/D` 提问卡片**——整块替换原生代码块壳，自带 **`我明白，跳过`** 按钮。
- **Borderless Shadow DOM right drawer** — pushes page width cleanly (no Chrome Side Panel border), draggable `280–560px`, toggled by **`Left Alt`** / `Alt+G` / `Esc`.
  **无边框 Shadow DOM 右侧抽屉**——默认推开压缩主对话宽度，支持 `280–560px` 拖拽调宽，**`Left Alt`** / `Alt+G` / `Esc` 快捷收放。
- **Left-sidebar conversation folders** — native `36px` / `14px` pill rows, `enableLearn` toggle, per-folder `+` new chat with locked `Deep / Sys` mode, and JSON backup import/export.
  **左侧栏对话分类**——对齐原生 `36px` / `14px` 圆角胶囊，支持分类级关闭学习节点、分类内 `+` 新建并锁定 `Deep / Sys` 模式以及 JSON 导入导出。
- **Node provenance & Context Fork** — inspect source snippets for any graph node, jump smoothly to the exact bubble, or fork context via `pending_fork.md`.
  **节点溯源与片段继承**——查看任意节点的历史来源片段、平滑滚动定位到原气泡，或通过 `pending_fork.md` 继承片段开新对话。

---

## Architecture / 架构

```text
gemini.google.com (Chrome MV3 extension v3.0.0)
  ├── Zero text modification in chat input / bubbles
  ├── Renders ask cards (+ skip), chem SVG, math copy, `考考我`, live MCP timeline
  ├── Writes local pointer: <workspaceRoot>/_learn_harness_active.json
  ├── Writes optional fork fragment: <subproject>/_learn_harness/pending_fork.md
  └── Talks to local HTTP bridge (http://127.0.0.1:17321/api/learn-memory/*)

Your existing MCP server (+ 3 tools from mcp-tools/learn-mcp-tools.mjs)
  ├── learn_get_active     ── reads active pointer, graph, misconceptions, pending_fork.md, LEARNER_PROFILE.md
  ├── learn_update_profile ── appends/updates shared <subproject>/LEARNER_PROFILE.md
  └── learn_update_graph   ── posts structured patches to local bridge (zero extra LLM API key)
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

### 2. Add the 3 MCP tools / 接入 3 个 MCP 工具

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

Keep **Saved Info** short as a router, and split teaching rules into focused single-purpose Skills (`learn-tutor`, `learn-quiz`, `learn-graph`, `gemini-chem`).
在「已保存信息」中只放简短总路由，把教学规则拆分为 4 个单职责 Skill（`learn-tutor`、`learn-quiz`、`learn-graph`、`gemini-chem`）。

```text
我用本地 MCP（learn_get_active / learn_update_graph / learn_update_profile）记录各科进度。讨论学习问题时先读取当前状态与模式（deep 或 sys）；若 active 为 false 按普通闲聊处理。辅导节奏按 learn-tutor，出题按 learn-quiz，图谱与画像按 learn-graph，讲化学结构时用 gemini-chem。
```

---

## Privacy & Scope / 隐私与范围

This repository intentionally contains **only** the Chrome MV3 extension (`src/`, `manifest.json`, `scripts/build.mjs`) and the standalone 3-tool MCP helper (`mcp-tools/learn-mcp-tools.mjs`).
本仓库仅包含 Chrome MV3 扩展源码与独立的 3 工具 MCP 注册片段。

No personal data, API keys, credentials, or unrelated MCP tools are included.
不包含任何个人路径、API Key、凭据或无关 MCP 工具。

## License / 许可协议

[MIT + NO CLAUDE License (MITNC-1.0)](LICENSE) (`SPDX-License-Identifier: LicenseRef-MITNC-1.0`) — permissive MIT-style terms for everyone except Anthropic, its affiliates, employees acting on its behalf, and Claude-related systems.
[MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)（`LicenseRef-MITNC-1.0`）——对除 Anthropic、其关联方、代表其行事的人员及 Claude 相关系统外的所有人保持 MIT 式宽松授权。
