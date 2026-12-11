# Breadboard for Antigravity Desktop

This directory is a self-contained Antigravity plugin powered by `@breadboard/mcp-app` (`ui://breadboard/app.html`) and registered in Antigravity's right-side auxiliary pane (`aux_pane`).

## Prerequisites

- Node.js `>= 22.5` (for built-in `node:sqlite`)
- `codebase-memory-mcp` installed on `PATH` (or `~/.local/bin/codebase-memory-mcp` or `CBM_BIN`)

## Build & Install Locally

From the monorepo root:

```sh
bun install
bun run verify
```

Then symlink this plugin directory into Antigravity's global plugins folder:

```sh
mkdir -p ~/.gemini/config/plugins
ln -sfn /path/to/breadboard/hosts/antigravity ~/.gemini/config/plugins/breadboard
```

Antigravity discovers new plugins automatically. When rebuilding an already running MCP server, restart `breadboard_breadboard` from **MCP Servers** settings (or refresh it via the Antigravity Language Server).

For fast UI iteration without restarting the server, set `BREADBOARD_APP_HTML` in `mcp_config.json` (or your environment) to point at `hosts/antigravity/dist/app.html` and reopen the side pane after `bun run build:antigravity`.

## Isolated Data Directory

Antigravity passes `--data-dir=${PLUGIN_DATA}` via `mcp_config.json`, keeping CBM SQLite caches, `ui-state.json`, and `communities.json` strictly isolated from DSH and other harnesses.

## Manual Smoke Test

1. Open a workspace conversation in Antigravity Desktop.
2. Open **Breadboard** from the right-side panel `+` menu, or ask the agent to *"Open Breadboard for this workspace"*.
3. Confirm the panel opens in the right-side auxiliary pane (`aux_pane`), matches light/dark theme switching live, and renders rails, pins, and directed jumper wires.
4. Exercise Expand/Collapse, Focus mode, Graph Search (`/` and `Ctrl+F`), `c` Center, Diff view, and Copy filepath.
5. Click **Preview** on a pin and confirm the file opens in an auxiliary file-view tab. *(Note: Antigravity's `toggle-aux-pane` opens the file without line-number navigation.)*
6. Ask the agent to create a custom community scheme, confirm it auto-activates in the Legend, and test 1-click **Refresh** sending the prompt back into chat.
