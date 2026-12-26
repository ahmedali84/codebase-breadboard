# Codebase Breadboard（DeepSeek Harness 插件）

[English](README.md) · [简体中文](README.zh-CN.md)

[Codebase Breadboard](https://github.com/ahmedali84/codebase-breadboard) 的 DeepSeek Harness（**DSH**）原生 Cordis/React 右侧边栏插件（`dsh-breadboard-graph`），底层由 [`codebase-memory-mcp`](https://github.com/DeusData/codebase-memory-mcp)（CBM）驱动。

<p align="center">
  <img src="https://raw.githubusercontent.com/ahmedali84/codebase-breadboard/media/hero-map.webp" alt="Codebase Breadboard 地图模式：纵向目录轨道、文件引脚，以及点击节点时按需显示的青色/琥珀色跳线" width="720" />
</p>

## 核心特性

- **稳定的纵向面包板布局：** 顶层目录为纵向**轨道（Rail）**，子目录为内联**分区（Section）**，文件为**引脚（Pin）**（尺寸随连接度变化，孤立文件显示为空心虚线）；拖拽排序、每轨 1–3 列排布、折叠分区与隐藏轨道均按工作区持久化保存。
- **按需依赖跳线：** 仅在点击选中文件或符号时绘制连线（**青色** = 出边依赖，**琥珀色** = 入边被依赖），在窄幅右侧边栏内依然清晰可读。
- **符号级连线与聚焦模式：** 内联展开文件与所属类（`Function`、`Method`、`Class`、`Interface`、`Type` 等）追踪符号级依赖，或点击 **Focus** 隔离单个节点邻域并支持 `← Back` 历史逐跳漫游。
- **内置与 AI 自定义社区：** 随时切换内置视图（`Coupling` Leiden 聚类、`Role`、`Recency`、`Off`），或在对话中让 Agent 基于真实 CBM 图谱按业务域/架构层生成自定义社区，并支持陈旧提示与一键 **Refresh**。
- **Git Diff 叠加：** 切换 **Map → Diff**，直接在架构图上查看 `Working tree`、`Last commit` 或任意自定义提交区间的变更，细粒度精确到 hunk 对应的展开符号。
- **两阶段图谱搜索：** 按 `/` 或 `Ctrl+F`（`@` 前缀直搜符号）模糊搜索，折叠容器带命中角标，并支持 `n` / `Shift+N` 临时窥视（ephemeral peek）且不打乱既有布局。

## 前置条件

- **DeepSeek Harness（DSH）`>=0.2.2-rc.1 <0.4.0`**（已在 `0.3.0-rc.4` 验证通过）
- 安装 [`codebase-memory-mcp`](https://github.com/DeusData/codebase-memory-mcp)（自动从 `CBM_BIN`、`PATH` 或 `~/.local/bin/codebase-memory-mcp` 探测）：
  ```sh
  curl -fsSL https://raw.githubusercontent.com/DeusData/codebase-memory-mcp/main/install.sh | bash -s -- --skip-config
  ```

## 从 npm 安装

```sh
dsh plugin --profile web add dsh-breadboard-graph
```

重启 `dsh web`（或等待 HMR 重载）后，在右侧边栏打开 **Breadboard**，或在对话中运行 `/breadboard`。

## 架构与原生 DSH 集成

- **宿主端（`dist/index.js`）：** 注册受鉴权的 `/api/breadboard` RPC 端点（基于 `connection.fetch.register`，零运行时外部依赖）、`/breadboard [status|refresh]` 斜杠命令，以及 4 个 Agent 工具（`breadboard_index`、`breadboard_graph_summary`、`breadboard_save_community_scheme`、`breadboard_manage_community_schemes`），默认以当前会话工作目录作为 `workspacePath`。
- **前端（`dist/client.js`）：** 原生 React 右侧边栏标签页（`icon.svg`），复用宿主注入的 React 渲染 `@breadboard/ui` 画布。
- **Bundle 元数据（`cordis.patch.yml`、`locale/*.json`）：** Cordis 插件补丁及中英双语（`en`、`zh-CN`）元数据。

## 隔离数据目录

所有 CBM SQLite 缓存、`ui-state.json` 与 `communities.json` 均存储在独立数据目录中，不会写入目标代码仓库（完全不污染 `git status`）：

1. `${DSH_PROFILE_DIR}/data/breadboard`（当设置 `DSH_PROFILE_DIR` 时）
2. `${DSH_HOME:-~/.dsh}/data/breadboard`

## 本地源码构建（开发）

在 [monorepo](https://github.com/ahmedali84/codebase-breadboard) 根目录运行（需要 [Bun](https://bun.sh)）：

```sh
bun install
bun run verify
dsh plugin --profile web add /path/to/codebase-breadboard/hosts/dsh
```

*（也可直接安装 [GitHub Releases](https://github.com/ahmedali84/codebase-breadboard/releases) 中的预构建 `dsh-breadboard-graph-*.tgz`。）*
