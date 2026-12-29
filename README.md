# Gemini Learn Bridge (`gemini-learning-tools` v3.2.0)

> A **zero-injection** Chrome Manifest V3 extension + four minimal MCP tools that turn `gemini.google.com` into a local-first learning workspace using your existing Gemini web quota.
>
> 一个**零提示词注入**的 Chrome MV3 扩展 + 4 个极简 MCP 工具，直接复用你已有的 **Gemini 网页端额度**，把网页聊天变成带多知识星图、学习画像与实时工具过程的本地学习工作台。

- **GitHub**: https://github.com/tonton-Ni/gemini-learning-tools
- **License**: [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)

---

## ✨ What's New in v3.2.0 / v3.2.0 更新亮点

See [CHANGELOG.md](CHANGELOG.md) for the full changelog.
完整更新日志见 [CHANGELOG.md](CHANGELOG.md)。

- **Multi-graph star maps per project** (`mcp-tools/learn-mcp-tools.mjs`, `src/drawer/DrawerApp.tsx`, `src/drawer/drawer.css`) — adds `learn_manage_graph` (`create` / `rename` / `switch`), requires `graphName` on `learn_update_graph`, returns `activeGraph` + `graphs[]` on `learn_get_active`, and adds a drawer switcher bar with inline `+ 新建` / `改名`.
  **单项目多星图管理**（`mcp-tools/learn-mcp-tools.mjs`、`src/drawer/DrawerApp.tsx`、`src/drawer/drawer.css`）——新增 `learn_manage_graph`（新建/改名/切换），`learn_update_graph` 必填 `graphName`，`learn_get_active` 返回星图列表，并在抽屉顶部提供切换与行内 `+ 新建` / `改名`。
- **`d3-force` 3.0 physics & Obsidian `力场` popover** (`src/drawer/LearnGraph.tsx`) — rewrites the graph engine with zero-dependency `d3-force` 3.0 math (phyllotaxis seed, `forceManyBody`, degree-biased `forceLink`, `forceCollide`, `forceX/Y`) and adds a collapsed top-right `力场` panel with 4 live sliders, optional drag-to-pin, and reset.
  **`d3-force` 3.0 物理与 Obsidian「力场」面板**（`src/drawer/LearnGraph.tsx`）——采用零依赖 `d3-force` 3.0 等价算法，右上角新增默认折叠的「力场」面板（向心力/排斥力/链接力/链接距离、拖动固定开关与重置）。
- **MCP timeline 24px content-box alignment fix** (`src/mcpActivity.ts`) — replaces `[class*="thought"]` with precise `isInsideThoughts()` checks, searches fallback containers sequentially, measures `<p>` content-box insets (honoring Gemini's `24px` side padding), locks on the first live paragraph frame, and observes the mounted parent container.
  **MCP 时间线 24px 精确对齐修复**（`src/mcpActivity.ts`）——移除会误杀 `has-thoughts` 响应的宽泛选择器，顺序查回退容器，按 `<p>` 内容盒计算左右 `24px` 内边距并在首段挂载同一帧锁定，同时监听父容器应对左侧栏折展。
- **Zero-pill blue-to-green math copy** (`src/mathCopy.ts`) — removes floating `复制公式` / `已复制 ✓` pills across both block and inline formulas; hover highlights blue and click copies LaTeX while smoothly turning green for `900ms`.
  **公式复制彻底去弹窗**（`src/mathCopy.ts`）——行间与行内公式均不再弹出「复制公式 / 已复制 ✓」胶囊，悬停蓝框、单击复制 LaTeX 后平滑过渡为淡绿描边 `900ms`。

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
gemini.google.com (Chrome MV3 extension v3.2.0)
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

Keep **Saved Info** short as a router, and split teaching rules into focused single-purpose Skills (`learn-tutor`, `learn-quiz`, `learn-graph`, `gemini-chem`).
在「已保存信息」中只放简短总路由，把教学规则拆分为 4 个单职责 Skill（`learn-tutor`、`learn-quiz`、`learn-graph`、`gemini-chem`）。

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
