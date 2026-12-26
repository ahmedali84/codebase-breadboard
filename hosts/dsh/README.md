# Codebase Breadboard for DeepSeek Harness (DSH)

[English](README.md) · [简体中文](README.zh-CN.md)

The DeepSeek Harness (**DSH**) Cordis/React right-sidebar plugin (`dsh-breadboard-graph`) for [Codebase Breadboard](https://github.com/ahmedali84/codebase-breadboard), powered by [`codebase-memory-mcp`](https://github.com/DeusData/codebase-memory-mcp) (CBM).

<p align="center">
  <img src="https://raw.githubusercontent.com/ahmedali84/codebase-breadboard/media/hero-map.webp" alt="Codebase Breadboard in Map mode showing vertical folder rails, file pins, and cyan/amber jumper wires on click" width="720" />
</p>

## Highlights

- **Deterministic vertical rails:** Top-level folders are vertical **rails**, subdirectories are inline **sections**, and files are **pins** (sized by connection count, hollow dashed when orphaned) — drag-to-reorder, 1–3 file columns per rail, folded sections, and hidden rails persist per workspace.
- **On-demand jumper wires:** Wires appear only for selected files or symbols (**cyan** = outgoing, **amber** = incoming), keeping dense codebases readable in a portrait side panel.
- **Inline symbol links & Focus mode:** Expand files and owner classes inline (`Function`, `Method`, `Class`, `Interface`, `Type`, etc.) to trace symbol-to-symbol wires, or click **Focus** to isolate a node's neighborhood and walk it hop-by-hop with `← Back` history.
- **Standard & AI-authored Communities:** Switch built-in lenses (`Coupling` Leiden clustering, `Role`, `Recency`, `Off`) or ask your agent in chat to classify the real CBM graph into custom conceptual communities with staleness detection and 1-click **Refresh**.
- **Git Diff overlay:** Flip **Map → Diff** for `Working tree`, `Last commit`, or any custom commit range down to hunk-attributed expanded symbols.
- **Two-stage Graph Search:** Fuzzy search (`/`, `Ctrl+F`, `@` for symbols) with match count badges on collapsed containers and non-destructive ephemeral peek (`n` / `Shift+N`).

## Prerequisites

- **DeepSeek Harness (DSH) `>=0.2.2-rc.1 <0.4.0`** (verified on `0.3.0-rc.4`)
- [`codebase-memory-mcp`](https://github.com/DeusData/codebase-memory-mcp) installed on `PATH`, `~/.local/bin/codebase-memory-mcp`, or `CBM_BIN`:
  ```sh
  curl -fsSL https://raw.githubusercontent.com/DeusData/codebase-memory-mcp/main/install.sh | bash -s -- --skip-config
  ```

## Install from npm

```sh
dsh plugin --profile web add dsh-breadboard-graph
```

Restart `dsh web` (or let HMR recompose), then open **Breadboard** from the right sidebar or run `/breadboard`.

## Architecture & Native DSH Integrations

- **Host bundle (`dist/index.js`):** Registers the authenticated `/api/breadboard` RPC endpoint (`connection.fetch.register`, zero runtime external dependencies), `/breadboard [status|refresh]` slash command, and 4 LLM agent tools (`breadboard_index`, `breadboard_graph_summary`, `breadboard_save_community_scheme`, `breadboard_manage_community_schemes`) defaulting `workspacePath` to the active session working directory.
- **Client bundle (`dist/client.js`):** Native React right-sidebar tab (`icon.svg`) hosting the shared `@breadboard/ui` canvas directly inside DSH Web using host-injected React.
- **Bundle metadata (`cordis.patch.yml`, `locale/*.json`):** Cordis plugin patch and localized (`en`, `zh-CN`) sidebar metadata.

## Isolated Data Directory

DSH stores its CBM SQLite caches, `ui-state.json`, and `communities.json` strictly isolated from other harnesses and outside your target repositories (`git status` stays untouched):

1. `${DSH_PROFILE_DIR}/data/breadboard` (if `DSH_PROFILE_DIR` is set)
2. `${DSH_HOME:-~/.dsh}/data/breadboard`

## Build & Install Locally (Development)

From the [monorepo](https://github.com/ahmedali84/codebase-breadboard) root (requires [Bun](https://bun.sh)):

```sh
bun install
bun run verify
dsh plugin --profile web add /path/to/codebase-breadboard/hosts/dsh
```

*(Alternatively, install a pre-built `dsh-breadboard-graph-*.tgz` bundle from [GitHub Releases](https://github.com/ahmedali84/codebase-breadboard/releases).)*

## Manual Smoke Test

1. Run `bun install && bun run verify` at the repo root.
2. Link `/path/to/codebase-breadboard/hosts/dsh` via `dsh plugin --profile web add ...` and restart `dsh web`.
3. Open a Git-backed workspace session and open **Breadboard** from the right sidebar (or run `/breadboard`).
4. Confirm rails, file pins, and cyan/amber jumper wires render and persist layout changes across reloads.
5. Exercise symbol expansion, Focus mode, Graph Search (`/` / `Ctrl+F`), Diff mode (`Working tree`, `Last commit`, `Custom range…`), and standard + AI-authored custom communities.
