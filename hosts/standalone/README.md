# Codebase Breadboard — Standalone App & MCP Server

Run **Codebase Breadboard** as a local standalone web/PWA codebase visualizer paired with a built-in MCP server (**Stdio** and **Streamable HTTP**), so any AI coding harness (**Antigravity Desktop & CLI**, Claude Code, Cursor, Codex, OpenCode, Zed, etc.) can inspect graphs, save custom community schemes live, and focus workspaces.

## Prerequisites

- **Node.js `>= 22.5`** (for built-in `node:sqlite`) or **Bun**
- [`codebase-memory-mcp`](https://github.com/DeusData/codebase-memory-mcp) installed on `PATH`, `~/.local/bin`, or `CBM_BIN`:
  ```sh
  curl -fsSL https://raw.githubusercontent.com/DeusData/codebase-memory-mcp/main/install.sh | bash -s -- --skip-config
  ```

## Quick Start

### Option 1: Configure once in your MCP harness *(recommended — zero-friction)*

Add `codebase-breadboard` to your harness MCP config (for **Antigravity Desktop & CLI**: `~/.gemini/config/mcp_config.json`):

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

Whenever your harness runs:
- `codebase-breadboard mcp` **silently** attaches to an already-running Breadboard UI server or starts one on `http://127.0.0.1:4317` (it never auto-opens browser tabs, fails over cleanly across multiple CLI sessions, and exits cleanly when all sessions close).
- Bookmark `http://127.0.0.1:4317` or install it once as a browser PWA app window (*Menu → Save and share → Install page as app*). It auto-reconnects seamlessly across harness restarts.
- Pass `"--headless"` (or `BREADBOARD_NO_UI=1`) for MCP-only mode without starting the local UI server, or `"--host", "0.0.0.0"` for remote VPS/VPN access.

### Option 2: Launch the Standalone UI directly from a terminal

```sh
npx codebase-breadboard /path/to/your/repo
```

This starts the local server on `http://127.0.0.1:4317`, opens your browser (pass `--no-open` to skip), and exposes:

- **App UI (installable PWA):** `http://127.0.0.1:4317`
- **Streamable HTTP MCP:** `http://127.0.0.1:4317/mcp`

If Breadboard is already running, running `npx codebase-breadboard /another/repo` switches the running instance to `/another/repo` cleanly.

To connect a harness to the running Streamable HTTP server directly:

```json
{
  "mcpServers": {
    "breadboard": {
      "url": "http://127.0.0.1:4317/mcp"
    }
  }
}
```

## Features

- **Workspace Switcher (`Cmd/Ctrl+K`):** Switch between recent, pinned, and MCP-active workspaces, or open any folder with `~/` directory autocomplete.
- **Follow MCP:** Automatically switches Breadboard when an agent calls MCP tools on another repo (or shows a non-intrusive toast if you are in Focus mode or Search).
- **Instant Custom Communities Live Sync:** Saving a custom scheme via `breadboard_save_community_scheme` recolors the open canvas immediately over SSE (over both HTTP and Stdio MCP).
- **Live Working-Tree File Watcher:** Debounced watcher refreshes Diff mode automatically as your agent edits files (toggleable in Settings).
- **In-UI Code & Diff Preview Side Panel:** Clicking **Preview** on any pin or expanded symbol opens a resizable, syntax-highlighted read-only preview pane right inside the Breadboard UI scrolled to that exact line. In **Diff** mode it opens a unified diff with dual `old | new` line gutters, `+A −D` counts, and a **Diff / File** toggle (including untracked, deleted, and custom commit-range diffs) — working identically on localhost and over remote VPS/VPN connections without spawning background processes. Use **Copy filepath** whenever you want to jump to your own text editor.
- **Isolated Storage:** Stored under `${XDG_DATA_HOME:-~/.local/share}/breadboard` (overridable via `--data-dir` or `BREADBOARD_DATA_DIR`), keeping target repositories and DSH/OpenCode data directories untouched.

## CLI Options

```text
Usage:
  codebase-breadboard [workspace-dir] [options]   Start standalone web app + Streamable HTTP MCP server
  codebase-breadboard mcp [options]               Run stdio MCP server (silently starts/attaches UI server)

Options:
  --port <port>          HTTP/MCP port (default: 4317, env: BREADBOARD_PORT)
  --host <host>          Bind address (default: 127.0.0.1, env: BREADBOARD_HOST)
  --data-dir <dir>       Isolated Breadboard data directory (env: BREADBOARD_DATA_DIR)
  --workspace <dir>      Initial/default workspace directory
  --no-open              Do not automatically open the browser (UI mode)
  --headless             MCP stdio only — do not auto-start the local Web UI server (env: BREADBOARD_NO_UI=1)
  -v, --version          Print version
  -h, --help             Show this help
```

<details>
<summary><strong>Build &amp; run from source (local development)</strong></summary>

From the monorepo root (requires [Bun](https://bun.sh)):

```sh
bun install
bun run build:standalone
bun run standalone -- /path/to/your/repo
```

For local stdio MCP testing without publishing to npm, point `"command": "node"` and `"args": ["/path/to/codebase-breadboard/hosts/standalone/dist/cli.js", "mcp"]`.

</details>
