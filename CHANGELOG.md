# Changelog

## v4.0.0 — 2027-01-02

### ✨ 新增与体验升级
- **节点小笔记（`note`）全链路（`src/drawer/DrawerApp.tsx`、`src/drawer/drawer.css`、`mcp-tools/learn-mcp-tools.mjs`）**：
  - 抽屉选中节点操作栏下方新增固定高度 `96px` 可滚动小笔记区，支持双击或点击 `+ 添加` / `编辑` 手动维护（`Ctrl+Enter` 保存、`Esc` 取消，切节点自动退出编辑）；
  - `learn_get_active` 返回节点时附带 `note`（超 400 字截断），`learn_update_graph` 的 `upsert_node` 新增可选 `note` 字段（支持 `\n` 换行，省略保留已有笔记，传空串清空）。
- **批量问答卡片、实测宽度自适应排版与同回答统一提交（`src/askCard.ts`、`src/adapter.ts`、`src/content.ts`）**：
  - 支持单题、多题批量对象 `{instruction, questions}` 及顶层 JSON 数组 `[...]`，拆分共同说明栏与题干（`____` 自动渲染下划线填空），并安全剥离误带的 `A:`/`B.` 等前缀；
  - 改为通过 Canvas `measureText` 实测像素宽度（无 DOM 环境回退比例字符权重）对比实际卡片内宽自动排布 `1×4` / `1×3` / `2+2` / `2+1` / `1×2` / `3+2` / `3列` / `1col`（配合 `@container` 窄屏自动降列），全面收紧竖向间距实现高密度紧凑单框；
  - 单题与多题均改为**预选态 + 各自「提交」/「跳过」**，同一条回答含多个 JSON 卡片时在发送前可点击「修改」撤回重选，等本回答全部卡片提交/跳过后自动汇总一次性发送；「考考我」按钮同步改为请求 1 组诊断题（1～4 道）。
- **MCP 节点命名上限放宽（`mcp-tools/learn-mcp-tools.mjs`）**：
  - 支持最多 24 中文字或 40 英文字符，更好适配英文词汇与短语星图。

### 🐞 修复
- **学习对话首轮隐藏引导与普通分类严格隔离（`src/promptInject.ts`、`src/sidebarFolders.ts`、`src/background.ts`、`src/content.ts`、`src/jumpToEvidence.ts`）**：
  - 修复从 `Deep` 会话切换到普通分类 `+` 新建对话时误显 `Deep/Sys` 的串扰；
  - 在学习星图空白首轮静默附带单行 MCP / Skill 引导提示，在页面用户气泡 DOM 中自动隐藏，并在溯源采集与跳转匹配中彻底剥离。
- **MCP 时间线防流式闪烁与新建首轮精准对齐（`src/mcpActivity.ts`、`src/content.ts`）**：
  - 将 `#lh-mcp-timeline` 挂载点外移至 `div.container`，脱离 Angular 流式重绘的 `.markdown-main-panel`；`MutationObserver` 改为 rAF 合批并增加流式生成期间暂停非必要卡片/DOM 扫描；
  - 新增 `lh_mcp_last_insets` 会话缓存与 `enable-lr26-response-chrome-updates` 的 `24px` 默认内边距回退，修复新建首轮调用 `learn_get_active` 时尚未出字导致的错位。

---

## v3.2.0 — 2026-12-29

### ✨ 新增与体验升级
- **单项目多星图管理（`mcp-tools/learn-mcp-tools.mjs`、`src/drawer/DrawerApp.tsx`、`src/drawer/drawer.css`）**：
  - 新增 `learn_manage_graph` 工具（支持 `create` / `rename` / `switch` 同一项目下的多张独立知识星图，如 `语法星图`、`词汇星图`）；
  - `learn_update_graph` 改为必填 `graphName`，确保节点精准写入指定星图；`learn_get_active` 支持按 `graphName` 查询并返回 `activeGraph` 与 `graphs[]`；
  - 右侧抽屉顶部新增星图切换栏，支持下拉切换、行内 `+ 新建` 与 `改名`。
- **`d3-force` 3.0 星图物理与 Obsidian「力场」面板（`src/drawer/LearnGraph.tsx`）**：
  - 重写为零依赖 `d3-force` 3.0 等价数学模型（叶序初始分布、反比平方斥力、按度数加权的 `forceLink`、`forceCollide`、`forceX/Y` 向心力与 `alpha` 降温）；
  - 右上角新增默认折叠的「力场」弹出面板，提供向心力、排斥力、链接力、链接距离 4 个实时滑块、「拖动后固定节点」开关（默认关闭，右键解除固定）及「重置力场与位置」。

### 🐞 修复
- **MCP 时间线 24px 精确对齐修复（`src/mcpActivity.ts`）**：
  - 移除会误杀外层 `has-thoughts` 响应容器的 `[class*="thought"]` 选择器，改为精准 `isInsideThoughts()` 判断并按优先级逐个查找回退容器；
  - 改为测量 `<p>` / 标题等内容盒 `getContentBox()`（兼容 Gemini 在 `<p>` 上施加的左右 `24px` 内边距），在出字前继承上一轮缩进，并在首段挂载同一帧锁定（`lockedOnLiveTextBlock`）；`ResizeObserver` 同时监听当前父容器以响应左侧栏折展。
- **公式复制彻底去弹窗（`src/mathCopy.ts`）**：
  - 移除浮动 `#lh-math-copy-btn` 与所有「复制公式 / 已复制 ✓」胶囊；行间与行内公式统一悬停蓝框、单击复制 LaTeX 后平滑过渡为淡绿描边（`900ms`），并补充 `math-block` / `math-inline` 标签匹配与 `WeakMap` 防闪烁计时。

---

## v3.1.0 — 2026-12-27

### ✨ 新增与体验升级
- **原生 Obsidian 风格星图物理（`src/drawer/LearnGraph.tsx`）**：
  - 引入 `d3-force` 式 `alpha` 冷却机制与更均衡的斥力/边长/引力参数（不再松手就缩成一团，也不会过于松散）；
  - 支持**拖到哪停到哪（Pinning）**，刷新数据仍保持固定位置，右键节点可解除固定重新自由浮动；
  - 节点半径按连线度数自然分级，默认连线收细为 `0.85px`，拉远缩放时非聚焦标签平滑淡出。
- **更干净稳定的抽屉布局（`src/drawer/DrawerApp.tsx`、`src/drawer/drawer.css`、`src/drawer/mount.tsx`）**：
  - 移除底部「后台记忆日志」区域，将「来源片段」改为固定高度 `168px` 可滚动区域，切换节点不再引起上方星图跳动；
  - `deep` 与 `sys` 模式统一共享当前学科总知识图谱（不再拆散节点）；
  - 抽屉开合/推开过渡提速至 `80ms ease-out`，并在布局变化时派发 `lh-drawer-layout` 事件。
- **`learn_update_graph` 支持顺手写入画像（`mcp-tools/learn-mcp-tools.mjs`）**：
  - 新增可选 `profileNote` 参数，在更新图谱的同时可原子追加一行到项目根 `LEARNER_PROFILE.md`；`learn_get_active` 同步返回 `profileHint`。

### 🐞 修复
- **MCP 时间线零延迟精确对齐（`src/mcpActivity.ts`）**：
  - 改为严格按优先级查找 `.markdown-main-panel` → `message-content .markdown` → `.markdown` 并排除 `model-thoughts`，直接挂载到正文列内实现 0ms CSS 同帧排版；
  - `ResizeObserver` 改为监听 `document.body`，配合 `lh-drawer-layout` 逐帧同步消除按 `Alt` 推开抽屉时的 ≥0.3s 延迟；缓存渲染签名减少无谓重绘。
- **「跳转原对话」精准定位轮次重写（`src/jumpToEvidence.ts`）**：
  - 规范化 `你说/You said`、去重复、上下标转换，采用「精确子串 → 字符 bigram 重合度」双级匹配（覆盖提问与回答配对轮次，兼容 MCP 摘要）；
  - 新增跨会话 SPA 切换等待、无效 `web-default` 拦截、向上自动滚顶拉取懒加载历史，以及命中后防回弹滚动锁定。
- **行间公式无按钮直复制（`src/mathCopy.ts`）**：
  - 行间（块级）公式不再显示「复制公式」按钮或「已复制 ✓」胶囊，悬浮高亮后单击直接复制 LaTeX 并以淡绿描边闪光提示；行内公式保留简洁提示。
- **「考考我」对齐与普通分类防闪烁（`src/adapter.ts`、`src/content.ts`、`src/sidebarFolders.ts`）**：
  - `findActionBarContainer()` 严格定位横向 flex 操作栏，确保「考考我」始终紧贴 `⋯` 右侧；
  - 普通分类点击 `+` 新建对话时同步置位 `enableLearn=false`，杜绝 `Sys / Deep` 闪现。

---

## v3.0.0 — 2026-12-26

### ✨ 新增功能
- **实时 MCP 工具调用时间线（`src/mcpActivity.ts`）**：
  - 在 Gemini 对话顶部原地渲染可折叠的实时调用过程（类似 IDE Agent 时间线），显示当前调用的工具名、参数摘要、输出meta、耗时与成功/失败状态，点击单行可展开简短返回预览。
- **MCP 工具 `annotations` 权限声明（`mcp-tools/learn-mcp-tools.mjs`）**：
  - `learn_get_active` 声明 `readOnlyHint: true` / `idempotentHint: true`；`learn_update_profile` 与 `learn_update_graph` 声明 `destructiveHint: false`，帮助减少客户端重复安全确认弹窗。
- **抽屉错误边界（`DrawerErrorBoundary`）与双击自动居中**：
  - 节点画布双击改为安全包围盒居中适配（防 `NaN` 与拖偏黑屏），抽屉外层包裹 React 错误边界，异常时展示具体错误信息与「恢复视图」按钮。

### 🐞 修复与体验优化
- **行内长公式单击直复制**：移除 `width >= 160` 误判逻辑，严格按 `.math-inline` / `.math-block` 判断；长行内公式（如化学方程式）不再出现遮挡文字的 `复制公式` 按钮，单击直接复制 LaTeX。
- **`考考我` 按钮位置与时机重做**：
  - 仅在已归入学习分类的对话中出现；
  - 仅在输出完成且 Gemini 原生操作栏（`👍 👎 🔄 ⧉ ⋯`）渲染后出现，紧贴 `⋯` 右侧；
  - 自动提示词改为关联拆分后的 `learn-quiz` Skill（不再提及 JSON）。
- **修复跨标签页状态污染导致学科会话误显「普通对话」**：抽屉挂载和路由变化时强制按当前标签页真实 `chatId` 查询 `CHAT_SWITCHED`。
- **修复新建对话标题变 `Google Gemini` 与归类丢失**：
  - 新增 `isPlaceholderTitle()` 与 `pickBetterTitle()` 过滤占位标题，并在原生侧栏生成真实标题后自动回填；
  - 新增原子 `UPDATE_CHAT_TITLES` 消息（走 `withFolderWriteLock()` 串行锁），彻底杜绝后台回填覆盖 `folders` / `chatIds`。
- **修复首页显示上次旧节点与假跳转卡死**：空白 `/app` 首页不再展示上次会话的旧图谱；`navigateToGeminiChat()` 找不到原生 `<a>` 时改为正常加载避免 Angular 卡在伪造 URL。
- **红色节点状态文案调整**：`可能快忘记` 改为更准确的 **`存在误区`**。
- **热重载健壮性**：`DrawerApp.tsx` 统一使用 `safeSendMessage()` 包装全部 `chrome.runtime.sendMessage`，避免刷新扩展后旧标签页出现 `Extension context invalidated` 未捕获报错。

---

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
