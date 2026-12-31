# AGENTS.md

Operating rules for agents working in this repository. Product design, UX contract and roadmap live in [PLAN.md](PLAN.md) — do not duplicate them here.

## Commits and pushes

- **Do not run `git commit`, `git push`, `git rebase -i`, or `git commit --amend`** unless the human explicitly asks for it in that turn.
- Leave finished work in the working tree and report: files changed, what to look at, and the commands to verify.
- Never chain a commit onto unrelated work, and never bypass hooks with `--no-verify`.
- The human commits after manually testing the affected harness plugin(s) (DSH and/or OpenCode). Staged or unstaged does not matter; do not commit on their behalf.

## Definition of "done"

A passing build is not "tested". Before handing work back:

1. Run `bun run verify` (tests + build + artifact assertions). It must pass.
2. If the change affects the sidebar tab, rails/pins/wires, MCP App bridge, or CBM indexing, say so explicitly and list the manual smoke-test steps (rebuild, restart/reload DSH and/or OpenCode Desktop, open the Breadboard side-panel tab on a workspace).
3. Report anything you could not verify. Do not claim an in-DSH or in-OpenCode behavior works if you only ran the bundler.

## Repo facts

- Bun workspaces monorepo + TypeScript:
  - `packages/core` (`@breadboard/core` + `@breadboard/core/shared`): harness-agnostic CBM engine, SQLite projection, Git diff/recency, Leiden/lenses, isolated per-harness storage, and `BreadboardService`.
  - `packages/ui` (`@breadboard/ui` + `@breadboard/ui/logic` + `@breadboard/ui/preview`): host-agnostic React canvas UI (`<BreadboardApp host={BreadboardHost} />`), `--bb-*` CSS theme tokens, and opt-in shared in-UI Code & Diff Preview side panel (`<CodePreviewPane />`, used by Standalone and Demo).
  - `packages/mcp-app` (`@breadboard/mcp-app` + `@breadboard/mcp-app/bridge` + `@breadboard/mcp-app/chunking`): shared MCP Apps server (`ui://breadboard/app.html`, `open_breadboard`, 4 model tools, 11 app-only RPC tools), optional host capability protocol, `OpencodeEmbedTransport` (for top-level Rune `ui.embed` surfaces), and single-file browser entry.
  - `hosts/dsh` (`dsh-breadboard-graph`): DSH native Cordis/React plugin (`hosts/dsh/dist/`, loaded live by DSH through a `link:` dependency).
  - `hosts/opencode` (`opencode-breadboard`): OpenCode Desktop **Rune** (`>= 2.6.4`) plugin (`hosts/opencode/dist/server.js`, `rpc.js`, `app.html`, plus Psychoscript GUI in `hosts/opencode/gui/plugin.toml`, `init.js`, `bridge.js`, `icons/breadboard.svg`; right-side panel hosting `@breadboard/mcp-app` inside Rune `ui.embed`).
  - `hosts/demo` (`@breadboard/demo`, private): zero-install static browser demo for GitHub Pages (`hosts/demo/dist/index.html`, `demo.js`, `snapshot.json`, `preview-data.json`; committed data at `hosts/demo/data/`, regenerated via `bun run demo:snapshot`, previewed locally via `bun run demo:preview`).
  - `hosts/standalone` (`codebase-breadboard`): standalone local web/PWA app + Streamable HTTP (`/mcp`) & Stdio (`cli.js mcp`) MCP server for Antigravity Desktop/CLI and any MCP harness (`hosts/standalone/dist/cli.js`, `app.js`, `app.html`, `index.html`, `manifest.json`; run via `npx codebase-breadboard` or `bun run standalone -- /path/to/repo`).
- `bun run build` / `bun run build:dsh` / `bun run build:opencode` / `bun run build:demo` / `bun run build:standalone` / `bun run verify` (tests + builds + [`scripts/verify-dist.mjs`](scripts/verify-dist.mjs)).
- Hooks live in [`.githooks/`](.githooks/) via `core.hooksPath`; a fresh clone needs `bun install && bun run hooks:install`.
- The pre-commit hook only proves the bundle builds — it cannot prove the feature works.
