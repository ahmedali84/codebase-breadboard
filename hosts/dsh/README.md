# Breadboard for DeepSeek Harness (DSH)

This directory is the DeepSeek Harness (**DSH**) Cordis/React plugin (`dsh-breadboard-graph`) for [Codebase Breadboard](../../README.md), consisting of:

- **Host bundle (`dist/index.js`):** Registers the authenticated `/api/breadboard` RPC endpoint, `/breadboard [status|refresh]` slash command, and 4 LLM agent tools (`breadboard_index`, `breadboard_graph_summary`, `breadboard_save_community_scheme`, `breadboard_manage_community_schemes`) on the DSH host.
- **Client bundle (`dist/client.js`):** Native React right-sidebar tab (`icon.svg`) hosting the shared `@breadboard/ui` canvas directly inside DSH Web using host-injected React.
- **Bundle metadata (`cordis.patch.yml`, `locale/en.json`):** Cordis plugin patch and localized sidebar metadata.

## Prerequisites

- **DeepSeek Harness (DSH) `>=0.2.2-rc.1 <0.4.0`** (verified on `0.3.0-rc.4`)
- [`codebase-memory-mcp`](https://github.com/DeusData/codebase-memory-mcp) installed on `PATH`, `~/.local/bin/codebase-memory-mcp`, or `CBM_BIN`

## Install from npm

```sh
dsh plugin --profile web add dsh-breadboard-graph
```

Restart `dsh web` (or let HMR recompose), then open **Breadboard** from the right sidebar or run `/breadboard`.

## Build & Install Locally (Development)

From the monorepo root:

```sh
bun install
bun run verify
dsh plugin --profile web add /path/to/codebase-breadboard/hosts/dsh
```

*(Alternatively, install a pre-built `dsh-breadboard-graph-*.tgz` bundle from [GitHub Releases](https://github.com/ahmedali84/codebase-breadboard/releases), or install via `plugin_manager`.)*

## Native DSH Integrations

- **Right-sidebar panel:** Persistent `Breadboard` tab with custom SVG icon (`icon.svg`) synced to the active session's working directory.
- **Slash command (`/breadboard`):** Supports `/breadboard`, `/breadboard status`, and `/breadboard refresh`.
- **Authenticated RPC (`/api/breadboard`):** Uses DSH's `connection.fetch.register` channel with zero runtime external dependencies.
- **Agent tools:** Registers `breadboard_index`, `breadboard_graph_summary`, `breadboard_save_community_scheme`, and `breadboard_manage_community_schemes`, defaulting `workspacePath` to the current session working directory.

## Isolated Data Directory

DSH stores its CBM SQLite caches, `ui-state.json`, and `communities.json` strictly isolated from OpenCode and target repositories:

1. `${DSH_PROFILE_DIR}/data/breadboard` (if `DSH_PROFILE_DIR` is set)
2. `${DSH_HOME:-~/.dsh}/data/breadboard`

## Manual Smoke Test

1. Run `bun install && bun run verify` at the repo root.
2. Link `/path/to/codebase-breadboard/hosts/dsh` via `dsh plugin --profile web add ...` and restart `dsh web`.
3. Open a Git-backed workspace session and open **Breadboard** from the right sidebar (or run `/breadboard`).
4. Confirm rails, file pins, and cyan/amber jumper wires render and persist layout changes across reloads.
5. Exercise symbol expansion, Focus mode, Graph Search (`/` / `Ctrl+F`), Diff mode (`Working tree`, `Last commit`, `Custom range…`), and standard + AI-authored custom communities.
