# AGENTS.md

Operating rules for agents working in this repository. Product design, UX contract and roadmap live in [PLAN.md](PLAN.md) — do not duplicate them here.

## Commits and pushes

- **Do not run `git commit`, `git push`, `git rebase -i`, or `git commit --amend`** unless the human explicitly asks for it in that turn.
- Leave finished work in the working tree and report: files changed, what to look at, and the commands to verify.
- Never chain a commit onto unrelated work, and never bypass hooks with `--no-verify`.
- The human commits after manually testing the affected harness plugin(s) (DSH, Antigravity, and/or OpenCode). Staged or unstaged does not matter; do not commit on their behalf.

## Definition of "done"

A passing build is not "tested". Before handing work back:

1. Run `bun run verify` (tests + build + artifact assertions). It must pass.
2. If the change affects the sidebar tab, rails/pins/wires, MCP App bridge, or CBM indexing, say so explicitly and list the manual smoke-test steps (rebuild, restart/reload DSH, Antigravity MCP server, and/or OpenCode Desktop, open the Breadboard side-panel tab on a workspace).
3. Report anything you could not verify. Do not claim an in-DSH, in-Antigravity, or in-OpenCode behavior works if you only ran the bundler.

## Repo facts

- Bun workspaces monorepo + TypeScript:
  - `packages/core` (`@breadboard/core` + `@breadboard/core/shared`): harness-agnostic CBM engine, SQLite projection, Git diff/recency, Leiden/lenses, isolated per-harness storage, and `BreadboardService`.
  - `packages/ui` (`@breadboard/ui` + `@breadboard/ui/logic`): host-agnostic React canvas UI (`<BreadboardApp host={BreadboardHost} />`) and `--bb-*` CSS theme tokens.
  - `packages/mcp-app` (`@breadboard/mcp-app` + `@breadboard/mcp-app/bridge`): shared MCP Apps server (`ui://breadboard/app.html`, `open_breadboard` with `aux_pane` entrypoint, 4 model tools, 10 app-only RPC tools), optional `AppBridge` host capability protocol, and single-file browser entry.
  - `hosts/dsh` (`dsh-breadboard-graph`): DSH native Cordis/React plugin (`hosts/dsh/dist/`, loaded live by DSH through a `link:` dependency).
  - `hosts/antigravity`: Antigravity Desktop plugin (`plugin.json`, `mcp_config.json`, `hosts/antigravity/dist/server.mjs` + `app.html`).
  - `hosts/opencode` (`opencode-breadboard`): OpenCode Desktop plugin (`hosts/opencode/dist/server.js`, `rpc.js`, `gui-experimental.cjs`, `app.html`; right-side `Panel` hosting `AppBridge` + `iframe`).
- `bun run build` / `bun run build:dsh` / `bun run build:antigravity` / `bun run build:opencode` / `bun run verify` (tests + builds + [`scripts/verify-dist.mjs`](scripts/verify-dist.mjs)).
- Hooks live in [`.githooks/`](.githooks/) via `core.hooksPath`; a fresh clone needs `bun install && bun run hooks:install`.
- The pre-commit hook only proves the bundle builds — it cannot prove the feature works.
