# Breadboard for OpenCode Desktop

This directory is an OpenCode Desktop plugin (`opencode-breadboard`) that embeds the shared `@breadboard/mcp-app` UI inside OpenCode's native right-side panel (`region: "side"`) via `@opencode/plugin/gui` + `@modelcontextprotocol/ext-apps/app-bridge` (`AppBridge` + `PostMessageTransport`) and registers Breadboard's 4 LLM agent tools on the OpenCode server.

## Prerequisites

- OpenCode Desktop / CLI `>= 2.5.1` (with `./gui-experimental` panel support)
- `codebase-memory-mcp` installed on `PATH` (or `~/.local/bin/codebase-memory-mcp` or `CBM_BIN`)

## Build & Install Locally

From the monorepo root:

```sh
bun install
bun run verify
```

Then register this local plugin directory in your `opencode.json` / `opencode.jsonc` (global `~/.config/opencode/opencode.jsonc` or project-local `opencode.jsonc`):

```jsonc
{
  "plugins": [
    "/path/to/breadboard/hosts/opencode"
  ]
}
```

Restart or reload OpenCode Desktop so it picks up the server (`./dist/server.js`), RPC (`./dist/rpc.js`), and GUI (`./dist/gui-experimental.cjs`) entrypoints.

## Opening Breadboard

- Click **`+`** in the session right-side panel strip and choose **Breadboard**
- Or run `/breadboard` in the composer (or **Breadboard** in the Command Palette)

## Native OpenCode Integrations

- **Right-side panel (`region: "side"`):** Persistent side-panel tab with live workspace switching across sessions and worktrees.
- **File preview with line selection:** Clicking **Preview** on a file pin or expanded symbol highlights the symbol's line via `screen.file.selection.set(...)` and opens the file in OpenCode's side-panel file viewer.
- **Clipboard & chat prompts:** Copy actions delegate to `ctx.system.copy(...)`, and Breadboard's AI prompt / custom-lens Refresh buttons send prompts directly to the active OpenCode session via `client.session.prompt(...)`.
- **Agent tools:** Registers `breadboard_index`, `breadboard_graph_summary`, `breadboard_save_community_scheme`, and `breadboard_manage_community_schemes` on the OpenCode server, defaulting `workspacePath` to `ctx.location.directory`.

## Isolated Data Directory

OpenCode stores its CBM SQLite caches, `ui-state.json`, and `communities.json` strictly isolated from DSH and other harnesses:

1. `BREADBOARD_OPENCODE_DATA_DIR` environment variable (if set)
2. Plugin option `dataDir` in `opencode.json` (if configured)
3. Default: `${XDG_DATA_HOME:-~/.local/share}/opencode/breadboard`

## Manual Smoke Test

1. Run `bun run verify` at the repo root and restart/reload OpenCode Desktop.
2. Open a Git-backed workspace session in OpenCode Desktop.
3. Open **Breadboard** from the right-side panel **`+`** menu or run `/breadboard`.
4. Confirm the panel loads in the right-side region, matches OpenCode's light/dark theme live (toggle **Settings › Appearance**), and renders rails, pins, and directed jumper wires.
5. Switch to another session or worktree and confirm the Breadboard canvas updates to the newly routed workspace without reloading the app.
6. Exercise Expand/Collapse, Focus mode, Graph Search (`/` / `Ctrl+F`), `c` Center, Diff view, and **Copy filepath** (verifying clipboard paste works out of the sandboxed iframe).
7. Click **Preview** on an expanded symbol row and confirm OpenCode opens the file in a side tab with that symbol's line highlighted.
8. Ask the OpenCode agent to create a custom community scheme (invoking `breadboard_graph_summary` + `breadboard_save_community_scheme`), confirm it auto-activates in the Legend, and test 1-click **Refresh** sending the prompt back into the active OpenCode session.
