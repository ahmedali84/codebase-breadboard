# Breadboard for OpenCode Desktop (Rune)

This directory is an OpenCode Desktop **Rune** (`>= 2.6.4`) plugin (`opencode-breadboard`) consisting of:

- **Server & RPC (`dist/server.js`, `dist/rpc.js`, `dist/app.html`):** Registers Breadboard's 4 LLM agent tools and typed OpenCode RPC endpoints (`appHtml` and chunk-safe `dispatch`) on the OpenCode server.
- **Rune Psychoscript GUI (`gui/plugin.toml`, `gui/init.js`, `gui/bridge.js`, `gui/icons/breadboard.svg`):** Native right-side panel (`pane: "side"`), `+` launcher item, and `/breadboard` slash command hosting the shared `@breadboard/mcp-app` React UI inside Rune's isolated `ui.embed` surface over `Embeds.PostMessage` / `Embeds.Message`.

Legacy Electron / SolidJS (`<= 2.5.x`, `gui-experimental.cjs`) support has been dropped.

## Prerequisites

- **OpenCode Desktop (Rune) `>= 2.6.4`** (contract `1.22`; desktop native build with `Embeds` support — OpenCode Web `wasm32` does not support `ui.embed`)
- **OpenCode's optional browser engine** installed on demand (if not installed yet, Breadboard renders a native status card with an **Open Browser** button and **Retry**)
- `codebase-memory-mcp` installed on `PATH` (or `~/.local/bin/codebase-memory-mcp` or `CBM_BIN`)

## Install from npm

```sh
opencode plugin add opencode-breadboard
```

Or add `"opencode-breadboard"` manually to your **global** OpenCode config (`~/.config/opencode/opencode.jsonc`):

```jsonc
{
  "plugins": [
    "opencode-breadboard"
  ]
}
```

> **Why global config?** For security, OpenCode Desktop Rune's local-sidecar GUI discovery (`GET /api/plugin/gui`) scopes to the user's home directory and intentionally ignores project-local `.opencode/opencode.jsonc` files when discovering desktop GUI plugins.

Restart OpenCode Desktop and approve the first-run **Enable plugin "Breadboard"?** trust prompt (confirming the declared capabilities: `embeds` and `server-write`).

## Build & Install Locally (Development)

From the monorepo root:

```sh
bun install
bun run verify
```

Then point `"plugins"` in your **global** `~/.config/opencode/opencode.jsonc` at `/path/to/codebase-breadboard/hosts/opencode`, or launch Rune with hot reload for fast Psychoscript GUI iteration without re-approving the trust prompt on every edit to `gui/*.js`:

```sh
opencode-desktop --plugin-dir /path/to/codebase-breadboard/hosts/opencode/gui --plugin-hot
```

## Opening Breadboard

- Click **`+`** in the session right-side panel strip and choose **Breadboard**
- Or run `/breadboard` in the composer (or **Breadboard** in the Command Palette)

## Native OpenCode Rune Integrations

- **Right-side panel (`pane: "side"`):** Persistent side-panel tab with custom SVG icon (`gui/icons/breadboard.svg`) and live workspace switching across sessions on the active server.
- **Live Rune theme sync:** Resolves Rune's semantic palette (`Theme.Resolve(...)`) and configured sans/mono fonts (`Theme.Font(...)`) directly into SEP-1865 `--color-*` / `--font-*` CSS variables, staying in sync with light/dark mode and custom theme JSON files via `Theme.Changed`.
- **File preview with line selection:** Clicking **Preview** on a file pin or expanded symbol calls `Workspace.OpenFile(sessionId, relativePath, { startLine, endLine })` (falling back to `Links.Open` for cross-worktree paths) to open the file in OpenCode's side-panel viewer at the exact line.
- **Clipboard & chat prompts:** Copy actions delegate to `System.CopyText(...)`, and Breadboard's AI prompt / custom-lens **Refresh** buttons post directly to the active session via `Server.RequestAsync("POST", "/api/session/{id}/prompt", { text })`.
- **Bounded chunked RPC payloads:** Responses exceeding `96 KiB` automatically chunk into `96 KiB` slices through `ChunkTransferStore` and reassemble via `breadboard_app_read_chunk`, keeping every Psychoscript / `Embeds.PostMessage` / CDP frame well below Rune's `1 MiB` message cap and `65,536`-value `Data` cap.
- **Agent tools:** Registers `breadboard_index`, `breadboard_graph_summary`, `breadboard_save_community_scheme`, and `breadboard_manage_community_schemes` on the OpenCode server, defaulting `workspacePath` to `ctx.location.directory`.

## Isolated Data Directory

OpenCode stores its CBM SQLite caches, `ui-state.json`, and `communities.json` strictly isolated from DSH and other harnesses:

1. `BREADBOARD_OPENCODE_DATA_DIR` environment variable (if set)
2. Plugin option `dataDir` in `opencode.jsonc` (if configured)
3. Default: `${XDG_DATA_HOME:-~/.local/share}/opencode/breadboard`

## Manual Smoke Test

1. Run `bun install && bun run verify` at the repo root.
2. Register `/path/to/codebase-breadboard/hosts/opencode` in global `~/.config/opencode/opencode.jsonc` and restart OpenCode Desktop (`>= 2.6.4`).
3. Approve the **Enable plugin "Breadboard"?** trust prompt (verify it lists only `embeds` and `server-write`).
4. Open a Git-backed workspace session and open **Breadboard** from the right-side panel **`+`** menu or `/breadboard`.
   - If OpenCode's optional browser engine is not installed yet, confirm the native fallback card appears with **Open Browser** and **Retry**; install the engine and click **Retry**.
5. Confirm the panel loads in the right-side region with the custom Breadboard icon, matches OpenCode's light/dark theme and custom theme JSON live (toggle **Settings › Appearance**), and renders rails, pins, and directed jumper wires.
6. Switch to another session/workspace on the same server and confirm Breadboard updates to the newly routed workspace without reloading the app.
7. Exercise Wheel scroll, `Shift+Wheel` horizontal scroll, `Ctrl+Wheel` zoom, Expand/Collapse, right-click context menus, Focus mode, Graph Search (`/` and Top Bar search), `c` Center, Diff view, and **Copy filepath** (`System.CopyText`).
8. Click **Preview** on an expanded symbol row and confirm OpenCode opens the file in a side tab with that symbol's line selected (`Workspace.OpenFile`).
9. Ask the OpenCode agent to create a custom community scheme (invoking `breadboard_graph_summary` + `breadboard_save_community_scheme`), confirm it auto-activates in the Legend, and test 1-click **Refresh** sending the prompt back into the active OpenCode session.
