# Codebase Breadboard

<p align="center">
  <a href="https://ahmedali84.github.io/codebase-breadboard/"><img src="https://img.shields.io/badge/Live_Demo-Try_in_Browser-10b981" alt="Interactive Live Demo" /></a>
  <a href="https://github.com/ahmedali84/codebase-breadboard/actions/workflows/ci.yml"><img src="https://github.com/ahmedali84/codebase-breadboard/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/ahmedali84/codebase-breadboard/releases"><img src="https://img.shields.io/github/v/release/ahmedali84/codebase-breadboard?label=release" alt="Latest Release" /></a>
  <a href="https://www.npmjs.com/package/codebase-breadboard"><img src="https://img.shields.io/npm/v/codebase-breadboard?label=npm%20Standalone&color=0284c7" alt="npm: codebase-breadboard" /></a>
  <a href="https://www.npmjs.com/package/dsh-breadboard-graph"><img src="https://img.shields.io/npm/v/dsh-breadboard-graph?label=npm%20DSH&color=2563eb" alt="npm: dsh-breadboard-graph" /></a>
  <a href="https://www.npmjs.com/package/opencode-breadboard"><img src="https://img.shields.io/npm/v/opencode-breadboard?label=npm%20OpenCode&color=7c3aed" alt="npm: opencode-breadboard" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue" alt="License: MIT" /></a>
</p>

<div align="center">
<details>
  <summary><strong>Read this in other languages</strong></summary>

  **English** · [简体中文](README.zh-CN.md)

</details>
</div>

A codebase visualizer for AI coding harnesses — available as a **Standalone App & MCP Server** (for **Antigravity Desktop/CLI**, Claude Code, Cursor, Codex, and any MCP harness) and as native right-side-panel plugins for **DeepSeek Harness** and **OpenCode Desktop**, powered by [codebase-memory-mcp (CBM)](https://github.com/DeusData/codebase-memory-mcp).

## Overview

<p align="center">
  <img src="https://github.com/ahmedali84/codebase-breadboard/blob/media/hero-map.webp?raw=true" alt="Codebase Breadboard in Map mode showing vertical folder rails, file pins, and cyan/amber jumper wires on click" width="760" />
</p>

<p align="center">
  <strong><a href="https://ahmedali84.github.io/codebase-breadboard/">Try the interactive live demo in your browser →</a></strong><br />
  <sub>Zero install — explore this repo's real graph, symbol wires, communities, Git diff ranges, and search.</sub>
</p>

Top-level folders are vertical **rails**, subdirectories are inline **sections**, and files are **pins** (sized by connection count, hollow dashed when orphaned). Wires only appear for what you click: **cyan** = outgoing, **amber** = incoming. Everything is laid out to fit a portrait side panel right next to your chat, and your layout tweaks — drag-to-reorder rails/pins, 1–3 file columns per rail, folded sections, hidden rails (which still aggregate wires onto their `+` anchor), and file/symbol preview at source line — persist per workspace.

### Why another codebase graph?

AI coding agents are great at turning a two-sentence prompt into 14 edited files and 3 new abstractions. The hard part isn't writing the code anymore — it's answering one question without opening 14 tabs: **"what did my agent actually write?"**

<p align="center">
  <img src="https://github.com/ahmedali84/codebase-breadboard/blob/media/drake-meme.jpg?raw=true" alt="Drake rejecting a tangled force-directed codebase hairball and approving Breadboard's vertical rails and on-demand jumper wires" width="520" />
</p>

We already have codebase graph tools, so why build this?

- **vs. [Graphify](https://github.com/Graphify-Labs/graphify):** Graphify drops a `graphify-out/` folder into your repo and opens a force-directed `graph.html` hairball in a browser. It makes a great screenshot, then nodes reshuffle on the next build, labels collide, you lose spatial memory, and `git status` has a new folder to ignore.
- **vs. vanilla [CBM](https://github.com/DeusData/codebase-memory-mcp):** CBM nails the hard part — a fast native AST indexer writing to local SQLite — which is why Breadboard uses it directly under the hood. Out of the box, though, CBM is either headless MCP tools for the model or a separate browser "galaxy" view detached from your session and your live Git diff.
- **What Breadboard does instead:** Runs CBM automatically in isolated storage outside your repo (leaving `git status` untouched), trades the circular hairball for deterministic vertical rails right inside your harness side panel, draws wires only on selection, and overlays Git diffs directly onto the same map.

### At a glance

- **[Symbol-level links](#symbol-level-links)** — Expand files and owner classes inline to trace function, method, and type dependencies.
- **[Focus mode](#focus-mode)** — Strip the canvas down to one node's neighborhood and walk the graph hop-by-hop.
- **[Communities](#communities)** — Switch between built-in lenses (`Coupling`, `Role`, `Recency`, `Off`) or ask your agent to build custom conceptual groupings.
- **[Diff mode](#diff-mode)** — Paint working-tree, last-commit, or custom-range Git diffs straight onto the architecture, down to hunk-level symbols.
- **[Search](#search)** — Two-stage fuzzy search (`/`, `Ctrl+F`) with match badges on collapsed containers and non-destructive peek.

---

## Features

### Symbol-level links

Double-click a file pin (or click its caret) to expand its declarations inline (`Function`, `Method`, `Class`, `Interface`, `Type`, etc.); owner classes expand the same way to show their members. Selecting a symbol switches from file wires to symbol-to-symbol dependency wires — solid when statically extracted, dashed when inferred — and links into collapsed files or hidden rails aggregate onto their pin or `+` anchor with a count. Use **Expand connected** from the active bar or right-click menu to chase a call chain across files without blowing up the rest of the board.

<p align="center">
  <img src="https://github.com/ahmedali84/codebase-breadboard/blob/media/symbols.webp?raw=true" alt="Symbol-level links in Breadboard with expanded files and directed symbol-to-symbol jumper wires" width="560" />
</p>

### Focus mode

Select a file or symbol and click **Focus** to hide every unrelated pin, empty section, and empty rail while freezing wires on the violet focus seed. Click any visible neighbor to inspect it, jump to its source line via **Preview**, or hit **Refocus here** to walk the graph hop-by-hop with `← Back` history. Press `Esc` (or **Exit Focus**) to snap back to the full board.

<p align="center">
  <img src="https://github.com/ahmedali84/codebase-breadboard/blob/media/focus.webp?raw=true" alt="Focus mode isolating a single symbol's connected neighborhood with frozen violet seed wires and hover wire spotlight" width="560" />
</p>

### Communities

#### Standard communities

Open the bottom-right **Community Legend** in `Map` mode to recolor the exact same layout through built-in lenses:

- **Coupling** — Deterministic Leiden clustering with `Coarse / Balanced / Fine` presets and fine-grained `γ` resolution.
- **Role** — Structural topology (entrypoints, hubs, connectors, leaves, orphans).
- **Recency** — Thermal Git modification heatmap (`Uncommitted` plus 2–6 adaptive time bands).
- **Off** — Monochrome pins when you just want wires.

Click any community row (or right-click a pin → **Isolate**) to keep that community in color while muting the rest.

<p align="center">
  <img src="https://github.com/ahmedali84/codebase-breadboard/blob/media/community-standard.webp?raw=true" alt="Community Legend open on the built-in Coupling Leiden lens with one community isolated in color" width="560" />
</p>

#### Custom communities

Ask your coding agent in chat to group the codebase by whatever mental model actually matters for your task — feature domains, data pipeline stages, trust boundaries, migration state, anything. Using Breadboard's agent tools (`breadboard_graph_summary`, `breadboard_save_community_scheme`, `breadboard_manage_community_schemes`), the agent inspects the real CBM graph instead of hallucinating paths and saves the scheme straight into the Legend. When files or commits change underneath it, Breadboard flags the scheme as stale and gives you a 1-click **Refresh** button that sends the update prompt back to your active chat.

> For example, tell your agent: *"Classify this workspace into two Breadboard communities: database & logic vs UI."* It reads the CBM graph, saves **`Database logic vs UI`** straight into the Legend, and recolors the board live:

<p align="center">
  <img src="https://github.com/ahmedali84/codebase-breadboard/blob/media/community-custom.webp?raw=true" alt="AI-authored custom community scheme active in the Community Legend with one-click Refresh and staleness indicator" width="560" />
</p>

### Diff mode

Flip **Map → Diff** to overlay Git status onto the breadboard: **green** = added, **red** = modified, **hollow dashed red** = deleted, **muted grey** = unchanged. Expanding a changed file shows hunk-attributed symbol status, folded sections and hidden rails carry status cues on their `+` anchors, and clicking any pin still draws its current dependency wires.

- **Working tree** — `HEAD → working tree` (staged, unstaged, and untracked files), automatically re-indexing when changed code files drift from CBM's cache.
- **Last commit** — One-click view of everything touched by the latest commit.
- **Custom range…** — Pick any `older → newer` commit pair (or a commit → `Working tree`) via two searchable commit comboboxes to review a branch, PR, or multi-turn agent run.

<p align="center">
  <img src="https://github.com/ahmedali84/codebase-breadboard/blob/media/diff.webp?raw=true" alt="Diff mode over a custom commit range showing added, modified, and deleted files alongside hunk-attributed expanded symbols" width="560" />
</p>

### Search

Press `/` or `Ctrl+F` inside the Breadboard pane (or click the search icon in the Top Bar) to search across folders, files, and symbols (`All · Folders · Files · Symbols`, or prefix with `@` for symbols). Stage 1 highlights visible matches inline and stamps numeric hit badges onto hidden rails, folded sections, and collapsed files. Press `Enter` to collapse into a slim canvas pill and step through hits with `n` / `Shift+N` — Breadboard **ephemerally peeks** inside collapsed containers as you step and folds them right back when you move on, leaving your saved layout alone.

<p align="center">
  <img src="https://github.com/ahmedali84/codebase-breadboard/blob/media/search.webp?raw=true" alt="Two-stage graph search filtering files and symbols with inline highlights, match badges on collapsed files, and live ephemeral peek" width="560" />
</p>

---

## Installation

### 1. Install `codebase-memory-mcp` (CBM)

Breadboard relies on the [`codebase-memory-mcp`](https://github.com/DeusData/codebase-memory-mcp) binary for indexing. On macOS/Linux, the quickest way to install just the binary is:

```sh
curl -fsSL https://raw.githubusercontent.com/DeusData/codebase-memory-mcp/main/install.sh | bash -s -- --skip-config
```

`--skip-config` skips wiring CBM into your editors' MCP configs — Breadboard locates `codebase-memory-mcp` automatically (`CBM_BIN`, `PATH`, or `~/.local/bin`) and runs indexing on its own in an isolated data directory. For Windows or manual installs, see the [codebase-memory-mcp repository](https://github.com/DeusData/codebase-memory-mcp).

### 2. Install for your harness

#### Standalone App & Any MCP Harness *(Antigravity Desktop/CLI, Claude Code, Cursor, Codex, …)*

Requires Node.js `>= 22.5`. Add [`codebase-breadboard`](https://www.npmjs.com/package/codebase-breadboard) once to your harness's MCP config (for Antigravity: `~/.gemini/config/mcp_config.json`):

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

Whenever your harness runs, Breadboard silently starts (or attaches to) its local Web/PWA UI at `http://127.0.0.1:4317` without popping open browser tabs — bookmark it or install it once as a browser app window, and it stays live with **Follow MCP**, live Diff watching, and in-UI Code & Diff Preview. Or launch it directly from any terminal with `npx codebase-breadboard /path/to/repo`. See [`hosts/standalone/README.md`](hosts/standalone/README.md) for `--headless`, remote `--host 0.0.0.0`, and Streamable HTTP (`/mcp`) options.

#### DeepSeek Harness (DSH `>=0.2.2-rc.1`)

Install [`dsh-breadboard-graph`](https://www.npmjs.com/package/dsh-breadboard-graph) directly from npm:

```sh
dsh plugin --profile web add dsh-breadboard-graph
```

Restart `dsh web` (or let HMR recompose), then open **Breadboard** from the right sidebar or run `/breadboard`. See [`hosts/dsh/README.md`](hosts/dsh/README.md) for local dev setup and data-directory details.

#### OpenCode Desktop (Rune `>= 2.6.4`)

Install [`opencode-breadboard`](https://www.npmjs.com/package/opencode-breadboard) globally via the CLI:

```sh
opencode plugin add opencode-breadboard
```

*(Or add `"opencode-breadboard"` under `"plugins"` in your **global** `~/.config/opencode/opencode.jsonc` — must be global because Rune ignores project-local GUI plugins for security.)*

Restart OpenCode Desktop, approve the first-run trust prompt (`embeds`, `server-write`), install OpenCode's optional browser engine if prompted, and open **Breadboard** from the side-panel `+` menu or `/breadboard`.

See [`hosts/opencode/README.md`](hosts/opencode/README.md) for dev hot-reload (`--plugin-dir`) and custom data-directory configuration.

<details>
<summary><strong>Build &amp; install from source (for local development)</strong></summary>

Requires [Bun](https://bun.sh):

```sh
git clone https://github.com/ahmedali84/codebase-breadboard.git
cd codebase-breadboard
bun install
bun run build
```

*(Run `bun run verify` instead of `bun run build` if you also want to execute the full test suite and bundle checks.)*

- **Standalone App / MCP:** run locally with `bun run standalone -- /path/to/repo` (or point MCP stdio at `node /path/to/codebase-breadboard/hosts/standalone/dist/cli.js mcp`).
- **DSH:** link the built plugin directory:
  ```sh
  dsh plugin --profile web add /path/to/codebase-breadboard/hosts/dsh
  ```
- **OpenCode Desktop:** point `"plugins"` in your global `~/.config/opencode/opencode.jsonc` at `"/path/to/codebase-breadboard/hosts/opencode"`.

</details>

---

For product design and the full UX contract, see [PLAN.md](PLAN.md). For monorepo architecture and contributor/verification commands, see [AGENTS.md](AGENTS.md). All CBM caches, UI layouts, and custom community schemes are stored outside your target repositories under each harness's own plugin data directory. Licensed under [MIT](LICENSE).
