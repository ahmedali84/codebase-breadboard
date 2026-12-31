# Codebase Breadboard

<p align="center">
  <a href="https://ahmedali84.github.io/codebase-breadboard/"><img src="https://img.shields.io/badge/%E5%9C%A8%E7%BA%BF%E6%BC%94%E7%A4%BA-Live_Demo-10b981" alt="在线交互式演示" /></a>
  <a href="https://github.com/ahmedali84/codebase-breadboard/actions/workflows/ci.yml"><img src="https://github.com/ahmedali84/codebase-breadboard/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/ahmedali84/codebase-breadboard/releases"><img src="https://img.shields.io/github/v/release/ahmedali84/codebase-breadboard?label=release" alt="Latest Release" /></a>
  <a href="https://www.npmjs.com/package/codebase-breadboard"><img src="https://img.shields.io/npm/v/codebase-breadboard?label=npm%20Standalone&color=0284c7" alt="npm: codebase-breadboard" /></a>
  <a href="https://www.npmjs.com/package/dsh-breadboard-graph"><img src="https://img.shields.io/npm/v/dsh-breadboard-graph?label=npm%20DSH&color=2563eb" alt="npm: dsh-breadboard-graph" /></a>
  <a href="https://www.npmjs.com/package/opencode-breadboard"><img src="https://img.shields.io/npm/v/opencode-breadboard?label=npm%20OpenCode&color=7c3aed" alt="npm: opencode-breadboard" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue" alt="License: MIT" /></a>
</p>

<div align="center">
<details>
  <summary><strong>切换语言 / Read this in other languages</strong></summary>

  [English](README.md) · **简体中文**

</details>
</div>

面向 AI 编程 Harness 的代码库可视化工具——提供**独立应用 + MCP Server**（支持 **Antigravity Desktop/CLI**、Claude Code、Cursor、Codex 及任意 MCP Harness）以及 **DeepSeek Harness**、**OpenCode Desktop** 原生右侧边栏插件，底层由 [codebase-memory-mcp (CBM)](https://github.com/DeusData/codebase-memory-mcp) 驱动。

## 概览

<p align="center">
  <img src="https://github.com/ahmedali84/codebase-breadboard/blob/media/hero-map.webp?raw=true" alt="Codebase Breadboard 地图模式：纵向目录轨道、文件引脚，以及点击节点时按需显示的青色/琥珀色跳线" width="760" />
</p>

<p align="center">
  <strong><a href="https://ahmedali84.github.io/codebase-breadboard/">在浏览器中体验零安装交互式在线演示 →</a></strong><br />
  <sub>无需安装 —— 直接探索本仓库的真实图谱、符号连线、社区视角、Git Diff 范围对比与搜索。</sub>
</p>

顶层目录映射为纵向**轨道（Rail）**，子目录为内联**分区（Section）**，文件则是**引脚（Pin）**（大小随连接数变化，孤立文件显示为空心虚线）。连线仅在点击选中时按需出现：**青色** = 依赖外部（出边），**琥珀色** = 被外部依赖（入边）。整体布局专为对话窗旁的竖屏侧边栏设计，你的所有布局调整——拖拽排序轨道/引脚、每条轨道 1–3 列文件排布、折叠分区、隐藏轨道（仍会把连线汇总到 `+` 锚点上）以及直达源码行的文件/符号预览——都会按工作区自动持久化保存。

### 为什么再造一个代码图谱工具？

如今的 AI 编程 Agent 很擅长把两句话的提示词变成 14 个改动文件和 3 层新抽象。真正的痛点早已不是“写代码”，而是在不点开 14 个标签页的前提下回答一个问题：**“我的 Agent 到底改了什么？”**

<p align="center">
  <img src="https://github.com/ahmedali84/codebase-breadboard/blob/media/drake-meme.jpg?raw=true" alt="拒绝一团乱麻的力导向代码图谱，选择 Breadboard 纵向轨道与按需跳线" width="520" />
</p>

市面上已有不少代码图谱工具，为什么还要做 Breadboard？

- **对比 [Graphify](https://github.com/Graphify-Labs/graphify)：** Graphify 会在你的仓库里生成 `graphify-out/` 目录，并在浏览器里打开一张力导向的 `graph.html`“毛线球”。截图很好看，但下次构建后节点位置全乱、标签互相遮挡、难以形成空间记忆，还会弄脏 `git status`。
- **对比原生 [CBM](https://github.com/DeusData/codebase-memory-mcp)：** CBM 把最难的部分做到了极致——高速原生 AST 索引并落盘本地 SQLite——这也是 Breadboard 直接在底层复用它的原因。但开箱状态下，CBM 要么是只给模型调用的无头 MCP 工具，要么是脱离会话和实时 Git Diff 的独立浏览器“星系图”。
- **Breadboard 的做法：** 在仓库外部的独立数据目录中自动运行 CBM（完全不污染 `git status`）；用稳定的纵向电路面包板轨道替代杂乱的圆形毛线球，直接嵌在 Harness 右侧边栏；仅在选中时绘制连线，并把 Git Diff 原地叠加到同一张架构图上。

### 核心能力一览

- **[符号级连线](#符号级连线)** — 在面板内展开文件与所属类，追踪函数、方法和类型级依赖。
- **[聚焦模式](#聚焦模式)** — 一键收起无关节点，围绕单个文件或符号逐跳漫游依赖邻域。
- **[社区分组](#社区分组)** — 在内置视图（`Coupling`、`Role`、`Recency`、`Off`）间切换，或直接让 Agent 按你的业务心智模型生成自定义分组。
- **[Diff 模式](#diff-模式)** — 把工作区改动、最近一次提交或任意提交区间的 Git Diff 直接涂色到架构图上，细粒度精确到 hunk 对应的符号。
- **[搜索](#搜索)** — 两阶段模糊搜索（`/`、`Ctrl+F`），折叠容器带命中角标，并支持不破坏布局的临时窥视（ephemeral peek）。

---

## 功能详解

### 符号级连线

双击文件引脚（或点击展开箭头）即可内联展开声明（`Function`、`Method`、`Class`、`Interface`、`Type` 等）；类节点同样支持展开查看成员。选中某个符号后，画布会从文件连线切换为符号到符号的依赖连线——实线表示静态提取，虚线表示推断关系；指向折叠文件或隐藏轨道的连线会自动聚合到对应引脚或 `+` 锚点并附带计数。使用顶部栏或右键菜单中的 **Expand connected**，即可跨文件顺藤摸瓜追调用链，而不必展开整张画布。

<p align="center">
  <img src="https://github.com/ahmedali84/codebase-breadboard/blob/media/symbols.webp?raw=true" alt="Breadboard 符号级连线：展开文件与定向符号依赖跳线" width="560" />
</p>

### 聚焦模式

选中任意文件或符号并点击 **Focus**，即可隐藏所有无关引脚、空分区和空轨道，同时将连线冻结在紫色的聚焦种子节点上。点击任意可见邻居节点可查看详情，点击 **Preview** 跳转至源码行，或点击 **Refocus here** 逐跳漫游图谱并支持 `← Back` 历史回退。按 `Esc`（或 **Exit Focus**）即可瞬间回到完整视图。

<p align="center">
  <img src="https://github.com/ahmedali84/codebase-breadboard/blob/media/focus.webp?raw=true" alt="聚焦模式：隔离单个符号的邻域并冻结紫色种子连线，悬停高亮关联连线" width="560" />
</p>

### 社区分组

#### 内置社区视图

在 `Map` 模式下打开右下角的 **Community Legend**，无需改变任何节点位置即可切换不同视角为架构图着色：

- **Coupling** — 确定性 Leiden 社区聚类，支持 `Coarse / Balanced / Fine` 预设及精细的 `γ` 分辨率滑块。
- **Role** — 结构拓扑角色（入口节点、枢纽、连接器、叶子节点、孤立节点）。
- **Recency** — 基于 Git 修改时间的热力图（`Uncommitted` 加 2–6 档自适应时间区间）。
- **Off** — 单色引脚模式，专注查看连线本身。

点击图例中的任意社区行（或右键引脚 → **Isolate**），即可高亮该社区并淡化其余节点。

<p align="center">
  <img src="https://github.com/ahmedali84/codebase-breadboard/blob/media/community-standard.webp?raw=true" alt="内置 Coupling Leiden 社区图例与单个社区隔离高亮" width="560" />
</p>

#### AI 自定义社区

直接在对话里让你的编程 Agent 按照当前任务真正关心的维度给代码库分组——业务域、数据流水线阶段、安全边界、迁移进度，任意心智模型皆可。借助 Breadboard 暴露的 Agent 工具（`breadboard_graph_summary`、`breadboard_save_community_scheme`、`breadboard_manage_community_schemes`），Agent 会读取真实的 CBM 图谱而非凭空编造路径，并将分组方案直接保存到图例中。当底层文件或提交变化导致方案过时，Breadboard 会标记陈旧状态并提供一键 **Refresh** 按钮，将更新提示发回当前会话。

> 例如，你可以对 Agent 说：*“把这个工作区按两个 Breadboard 社区分类：数据库与核心逻辑 vs UI。”* 它会读取 CBM 图谱，将 **`Database logic vs UI`** 直接写入图例，并实时为画布重新着色：

<p align="center">
  <img src="https://github.com/ahmedali84/codebase-breadboard/blob/media/community-custom.webp?raw=true" alt="AI 生成的自定义社区方案已激活，图例支持一键 Refresh 与陈旧提醒" width="560" />
</p>

### Diff 模式

将视图从 **Map → Diff** 切换，即可把 Git 变更状态直接叠加到面包板上：**绿色** = 新增，**红色** = 修改，**空心红色虚线** = 删除，**灰暗** = 未改动。展开变更文件可看到按 hunk 精确归因的符号变更状态，折叠分区与隐藏轨道会在 `+` 锚点上汇总状态提示，且点击任意引脚依然可以查看其当前依赖连线。

- **Working tree** — `HEAD → working tree`（涵盖已暂存、未暂存与未跟踪文件），当改动的代码文件与 CBM 缓存不一致时自动增量重索引。
- **Last commit** — 一键查看最近一次提交触及的全部文件与符号。
- **Custom range…** — 通过两个可搜索提交下拉框选择任意 `older → newer` 区间（或某个提交 → `Working tree`），用于审查分支、PR 或多轮 Agent 修改。

<p align="center">
  <img src="https://github.com/ahmedali84/codebase-breadboard/blob/media/diff.webp?raw=true" alt="自定义提交区间的 Diff 模式：展示增删改文件及展开后的 hunk 级符号状态" width="560" />
</p>

### 搜索

在 Breadboard 面板内按 `/` 或 `Ctrl+F`（或点击顶部栏搜索图标），即可跨目录、文件与符号实时搜索（支持 `All · Folders · Files · Symbols` 过滤，输入 `@` 前缀可直搜符号）。第一阶段内联高亮可见命中项，并在隐藏轨道、折叠分区和折叠文件上标出命中数量角标。按 `Enter` 收起为精简浮窗，并用 `n` / `Shift+N` 逐个跳转命中结果——Breadboard 会在步进时**临时窥视（ephemeral peek）**折叠容器内部，离开后自动折叠还原，绝不打乱你保存好的布局。

<p align="center">
  <img src="https://github.com/ahmedali84/codebase-breadboard/blob/media/search.webp?raw=true" alt="两阶段图谱搜索：过滤文件与符号、折叠节点命中角标以及实时临时窥视" width="560" />
</p>

---

## 安装指南

### 1. 安装 `codebase-memory-mcp` (CBM)

Breadboard 依赖 [`codebase-memory-mcp`](https://github.com/DeusData/codebase-memory-mcp) 二进制文件进行代码索引。在 macOS/Linux 上，最快捷的安装方式（仅安装二进制）为：

```sh
curl -fsSL https://raw.githubusercontent.com/DeusData/codebase-memory-mcp/main/install.sh | bash -s -- --skip-config
```

`--skip-config` 会跳过修改编辑器的 MCP 配置——Breadboard 会自动探测 `codebase-memory-mcp`（依次检查 `CBM_BIN`、`PATH` 与 `~/.local/bin`）并在隔离数据目录中自行完成索引。Windows 或手动安装请参考 [codebase-memory-mcp 仓库](https://github.com/DeusData/codebase-memory-mcp)。

### 2. 安装到你的 Harness

#### 独立应用与任意 MCP Harness *（Antigravity Desktop/CLI、Claude Code、Cursor、Codex 等）*

需要 Node.js `>= 22.5`。只需在你的 Harness MCP 配置中添加一次 [`codebase-breadboard`](https://www.npmjs.com/package/codebase-breadboard)（Antigravity 配置文件路径为 `~/.gemini/config/mcp_config.json`）：

```json
{
  "mcpServers": {
    "breadboard": {
      "command": "npx",
      "args": ["-y", "codebase-breadboard", "mcp"]
    }
  }
}
```

每当 Harness 启动时，Breadboard 会在后台静默启动（或附着到）本地 Web/PWA 界面 `http://127.0.0.1:4317`（不会自动弹出浏览器标签页）；将其加入书签或安装为独立浏览器应用窗口后即可随时打开，并支持 **Follow MCP**、实时 Diff 监听与内置代码/Diff 预览面板。你也可以直接运行 `npx codebase-breadboard /path/to/repo` 手动启动。更多 `--headless`、远程 `--host 0.0.0.0` 与 Streamable HTTP（`/mcp`）配置详见 [`hosts/standalone/README.md`](hosts/standalone/README.md)。

#### DeepSeek Harness (DSH `>=0.2.2-rc.1`)

直接从 npm 安装 [`dsh-breadboard-graph`](https://www.npmjs.com/package/dsh-breadboard-graph)：

```sh
dsh plugin --profile web add dsh-breadboard-graph
```

重启 `dsh web`（或等待 HMR 重载）后，在右侧边栏打开 **Breadboard**，或在对话中运行 `/breadboard`。本地开发与数据目录配置详见 [`hosts/dsh/README.md`](hosts/dsh/README.md)。

#### OpenCode Desktop (Rune `>= 2.6.4`)

通过 CLI 全局安装 [`opencode-breadboard`](https://www.npmjs.com/package/opencode-breadboard)：

```sh
opencode plugin add opencode-breadboard
```

*（或者手动将 `"opencode-breadboard"` 添加到**全局** `~/.config/opencode/opencode.jsonc` 的 `"plugins"` 数组中——必须写入全局配置，出于安全策略 Rune 会忽略项目级的 GUI 插件配置。）*

重启 OpenCode Desktop，在首次启动的信任弹窗中同意权限（`embeds`、`server-write`），按提示安装 OpenCode 可选浏览器引擎后，即可从右侧边栏 `+` 菜单或 `/breadboard` 打开 **Breadboard**。

关于开发热重载（`--plugin-dir`）与自定义数据目录配置，详见 [`hosts/opencode/README.md`](hosts/opencode/README.md)。

<details>
<summary><strong>从源码构建并安装（本地开发）</strong></summary>

需要安装 [Bun](https://bun.sh)：

```sh
git clone https://github.com/ahmedali84/codebase-breadboard.git
cd codebase-breadboard
bun install
bun run build
```

*（如需同时运行完整测试套件与构建产物校验，可将 `bun run build` 替换为 `bun run verify`。也可直接从 [GitHub Releases](https://github.com/ahmedali84/codebase-breadboard/releases) 下载预构建的 `.tgz` 插件包。）*

- **独立应用 / MCP：** 运行 `bun run standalone -- /path/to/repo`（或将 MCP stdio 指向 `node /path/to/codebase-breadboard/hosts/standalone/dist/cli.js mcp`）。
- **DSH：** 链接本地构建目录：
  ```sh
  dsh plugin --profile web add /path/to/codebase-breadboard/hosts/dsh
  ```
- **OpenCode Desktop：** 将全局 `~/.config/opencode/opencode.jsonc` 中的 `"plugins"` 指向 `"/path/to/codebase-breadboard/hosts/opencode"`。

</details>

---

产品设计与完整 UX 约定请参阅 [PLAN.md](PLAN.md)；Monorepo 架构与开发/校验命令请参阅 [AGENTS.md](AGENTS.md)。所有 CBM 缓存、UI 布局和自定义社区方案均独立存放在各 Harness 专属插件数据目录下，不会写入目标代码仓库。基于 [MIT](LICENSE) 协议开源。
