# AGENTS.md

Operating rules for agents working in this repository. Product design, UX contract and roadmap live in [PLAN.md](PLAN.md) — do not duplicate them here.

## Commits and pushes

- **Do not run `git commit`, `git push`, `git rebase -i`, or `git commit --amend`** unless the human explicitly asks for it in that turn.
- Leave finished work in the working tree and report: files changed, what to look at, and the commands to verify.
- Never chain a commit onto unrelated work, and never bypass hooks with `--no-verify`.
- The human commits after manually testing the plugin in DSH. Staged or unstaged does not matter; do not commit on their behalf.

## Definition of "done"

A passing build is not "tested". Before handing work back:

1. Run `bun run verify` (tests + build + artifact assertions). It must pass.
2. If the change affects the sidebar tab, rails/pins/wires, or CBM indexing, say so explicitly and list the manual smoke-test steps (rebuild, restart/reload DSH, open the Breadboard tab on a workspace).
3. Report anything you could not verify. Do not claim an in-DSH behavior works if you only ran the bundler.

## Repo facts

- Bun + TypeScript. `dist/` is gitignored build output, loaded live by DSH through a `link:` dependency.
- `bun run build` / `bun run verify` (tests + build + [`scripts/verify-dist.mjs`](scripts/verify-dist.mjs)).
- Hooks live in [`.githooks/`](.githooks/) via `core.hooksPath`; a fresh clone needs `bun run hooks:install`.
- The pre-commit hook only proves the bundle builds — it cannot prove the feature works.
