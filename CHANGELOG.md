# Changelog

## v2.0.0 — 2026-12-25

### ✨ 新增功能
- **跨对话共享的用户理解能力画像（`LEARNER_PROFILE.md`）**：
  - 在每个学习项目根目录自动维护 `LEARNER_PROFILE.md`，同项目下所有对话共享基础水平、理解偏好、薄弱前置与近期观察日志；
  - `learn_get_active` 自动读取并返回 `learnerProfile`，同时升级为主动触发型工具描述；
  - 新增 `learn_update_profile` MCP 工具（支持 `note` 增量追加与 `content` 整份整理，原子写入）；
  - `learn_update_graph` 描述内嵌严格掌握度标尺（`exposed` / `familiar` / `mastered` / `fading`）。
- **化学结构式 SVG 渲染器（`src/chemRenderer.ts`）**：
  - 整合 `chem` JSON 契约，整块替换 Gemini `<code-block>` 容器，渲染暗黑风格教材级 SVG 分子结构卡片（支持 `hideCarbon`、电荷、单/双/三/芳香键、楔形键、虚楔形键）。
- **Markdown / LaTeX 公式悬浮一键复制（`src/mathCopy.ts`）**：
  - 行间公式统一选中最宽容器，整框淡蓝高亮，右侧框内悬浮单一复用 `复制公式` 按钮，点击复制原始 LaTeX 源码。
- **溯源跳转精准定位（`src/jumpToEvidence.ts`）**：
  - 点击星图节点「跳转原对话」后，支持 SPA 无刷新跳转并平滑滚动到对应提问/回答气泡，附带 2.6 秒蓝色闪框提示。
- **更克制的提问节奏与原生级卡片**：
  - 提问卡片整块替换外层 `<code-block>`（移除 `JSON` / `Tree 代码` / 复制栏），选项竖排铺开带 `A/B/C/D` 徽标，新增 **「我明白，跳过」** 按钮；
  - 最新完成的学习回复末尾新增轻量 **「考考我」** 胶囊，支持阶段结束后按需出题。

### 🐞 修复与体验优化
- **左侧分类栏对齐原生视觉**：去除外框卡片，直接贴顶平铺；分类内对话行对齐 Gemini 原生全宽圆角胶囊（`36px` 高、`14px` 字号）。
- **修复切换对话卡顿与蓝色高亮错位**：新增 `syncActiveHighlight()` 原地切换 `.lh-active`、点击 0ms 乐观高亮、`popstate` 监听与 250ms 侧栏装饰节流。
- **消除切对话时的整页刷新**：抽离共享 `navigateToGeminiChat()`，找不到原生 `<a>` 时改用 `history.pushState` + `popstate` 软路由。
- **修复新建分类对话后归类丢失的并发竞态**：`background.ts` 新增 `withFolderWriteLock()` 串行写入队列，并修正 `handleRouteChange()` 误判逻辑。
- **收紧 `Deep / Sys` 胶囊显示条件**：新增严格 `isBlankAppPath()`，只在从学习分类 `+` 新建或继承片段的空白 `/app` 页面出现，不再出现在 `/skills`、`/gems` 或普通新对话中。
- **修复灰色占位节点点击跳回**：允许直接选中 `prereqs` / `next` 生成的灰色占位节点，并用 `useMemo` 避免画布无谓重建。

### 🧹 代码精简
- 删除已废弃的 `src/sidepanel/` 目录与死消息路由（`BEFORE_TURN` / `LOOKUP`）；
- 将分类栏 CSS 拆至独立 `src/sidebarFolders.css`；
- 将溯源跳转与高亮拆至独立 `src/jumpToEvidence.ts`。
