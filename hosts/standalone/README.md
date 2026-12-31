# Codebase Breadboard — Standalone App & MCP Server

Run Codebase Breadboard as a local standalone web/PWA app paired with an MCP server (**Streamable HTTP** and **Stdio**), so any AI coding harness (**Antigravity Desktop & CLI**, Claude Code, Cursor, Codex, OpenCode, Zed, etc.) can inspect graphs, save custom community schemes live, and focus workspaces.

## Prerequisites

- **Node.js `>= 22.5`** (for built-in `node:sqlite`) or **Bun**
- [`codebase-memory-mcp`](https://github.com/DeusData/codebase-memory-mcp) installed on `PATH`, `~/.local/bin`, or `CBM_BIN`

## Build & Run Locally

From the monorepo root:

```sh
bun install
bun run build:standalone
bun run standalone -- /path/to/your/repo
```

This starts the local server on `http://127.0.0.1:4317`, opens your browser (pass `--no-open` to skip), and exposes:

- **App UI (installable PWA):** `http://127.0.0.1:4317`
- **Streamable HTTP MCP:** `http://127.0.0.1:4317/mcp`

If Breadboard is already running, invoking `bun run standalone -- /another/repo` switches the running instance to `/another/repo` cleanly.

## Connecting Antigravity Desktop & CLI

Add Breadboard to `~/.gemini/config/mcp_config.json` using **either** transport:

### Option 1: Stdio *(recommended — zero-friction startup)*

Configure once and forget it: whenever Antigravity starts the MCP server, `cli.js mcp` **silently** attaches to an already-running Breadboard UI server or starts one on `http://127.0.0.1:4317` (never popping open browser tabs, and shutting down cleanly when your sessions exit). Bookmark `http://127.0.0.1:4317` or install it once as a browser PWA app window — it stays live and auto-reconnects across restarts.

```json
{
  "mcpServers": {
    "breadboard": {
      "command": "node",
      "args": ["/path/to/codebase-breadboard/hosts/standalone/dist/cli.js", "mcp"]
    }
  }
}
```

Pass `"--headless"` (or `BREADBOARD_NO_UI=1`) if you want MCP-only mode without starting the local UI server, or `"--host", "0.0.0.0"` for remote VPS/VPN access.

### Option 2: Streamable HTTP *(connect directly to a manually started server)*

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
