# Breadboard — Codebase Visualizer

A multi-harness desktop coding plugin (**DSH**, **Antigravity Desktop**, and
**OpenCode Desktop**) that visualizes a workspace codebase as a vertical
electronic breadboard: top-level directories are rails, files are pins, and
dependencies are directed jumper wires drawn on selection. The graph comes from
a managed [codebase-memory-mcp (CBM)](https://github.com/DeusData/codebase-memory-mcp)
index, so no manual CBM setup is required beyond having the binary installed. Pins
and owner classes expand inline to show selectable symbols, with a right-click
menu, `Expand/Collapse connected`, **Focus mode**, **two-stage Graph Search**
(`/` / `Ctrl+F`) with `c` Center, Collapse All, and DSH preview. Selecting a
symbol draws symbol-level wires; inferred edges are dashed. Long rails can be
widened into file columns; subfolder sections fold individually or all at once
from the rail header, and rails hide into compact `+` anchors. Rail and pin
order, column counts, folds, hidden rails, expanded nodes/symbols, and the active
lens persist per workspace and graph. In **Map** mode, a bottom-right **Community
Legend** switches between built-in lenses (`Coupling` Leiden with tunable
resolution, `Role`, `Recency` Git heatmap, `Off`), supports community color
isolation, and renders AI-created **Custom Community Schemes** with staleness
tracking and 1-click Refresh. A **Map / Diff** switch overlays Git status on the
same canvas (`HEAD → working tree`, `Last commit`, or a custom commit range via
searchable comboboxes): additions are green, modifications red, deletions hollow
dashed red, and unchanged pins muted grey, with `+A ~M -D` and the range in the
status bar.

Product design and the UX contract live in [PLAN.md](PLAN.md).

## Naming contract

The plugin uses one identity string everywhere DSH resolves a package:

| Declaration | Value |
|---|---|
| `package.json` `name` | `dsh-breadboard-graph` |
| Host plugin `export const name` | `dsh-breadboard-graph` |
| `cordis.patch.yml` row `id` and `name` | `dsh-breadboard-graph` |
| Client `window.__ModuleLoader__.load({ id })` | `dsh-breadboard-graph` |

`bun run verify` enforces these invariants. The shorter user-facing names stay
stable: the display title is **Breadboard**, the right-sidebar tab kind is
`breadboard`, the command is `/breadboard`, and the agent tools are
`breadboard_index`, `breadboard_graph_summary`,
`breadboard_save_community_scheme`, and `breadboard_manage_community_schemes`.

The unscoped npm name `dsh-breadboard` is deliberately not used: an unrelated
embedded-hardware DSH plugin already publishes as `@noob-stupid/dsh-breadboard`.
The `-graph` qualifier keeps the Breadboard brand while making this plugin's
identity unambiguous.

## Install locally

First install workspace dependencies and build all host bundles from the repo root:

```sh
bun install
bun run verify
```

### DeepSeek Harness (DSH)

The DSH package lives in [`hosts/dsh`](hosts/dsh) (`private: true`, zero runtime
dependencies) and is meant to be linked from a checkout:

```sh
dsh plugin --profile web add /path/to/breadboard/hosts/dsh
```

or, with the agent's `plugin_manager`, install `/path/to/breadboard/hosts/dsh` as
a bundle. DSH appends `dsh-breadboard-graph` to the profile's bundle list because
the manifest declares `dsh.bundle`.

Restart `dsh web` (or let HMR recompose) and open the Breadboard tab from the
right sidebar, or run `/breadboard` in a session.

### Antigravity Desktop

The Antigravity plugin lives in [`hosts/antigravity`](hosts/antigravity) and
renders in Antigravity's right-side auxiliary pane (`aux_pane`) via MCP Apps:

```sh
mkdir -p ~/.gemini/config/plugins
ln -sfn /path/to/breadboard/hosts/antigravity ~/.gemini/config/plugins/breadboard
```

Open **Breadboard** from the right-side panel `+` menu or ask the agent to open
Breadboard for your workspace. See [`hosts/antigravity/README.md`](hosts/antigravity/README.md)
for rebuild/refresh and Antigravity smoke-test details.

### OpenCode Desktop

The OpenCode plugin lives in [`hosts/opencode`](hosts/opencode) and embeds the
shared Breadboard MCP App inside OpenCode's native right-side panel
(`region: "side"`) using `@opencode/plugin/gui` + `AppBridge` + `iframe`, while
registering the 4 Breadboard agent tools on the OpenCode server.

Add the local plugin path to `~/.config/opencode/opencode.jsonc` (or a project
`opencode.jsonc`):

```jsonc
{
  "plugins": [
    "/path/to/breadboard/hosts/opencode"
  ]
}
```

Restart/reload OpenCode Desktop and open **Breadboard** from the side-panel `+`
menu or `/breadboard`. See [`hosts/opencode/README.md`](hosts/opencode/README.md)
for isolated storage configuration and OpenCode smoke-test details.

## Develop

```sh
bun install             # install workspace dependencies (MCP SDK, React, OpenCode plugin SDK)
bun run hooks:install   # once per clone: pre-commit build check
bun test                # core, UI logic, DSH RPC, MCP App, and OpenCode bridge tests
bun run build           # build hosts/dsh, hosts/antigravity, and hosts/opencode dist/
bun run verify          # tests + builds + artifact, sandbox VM & live Node stdio checks
```

Each `hosts/*/dist/` directory is gitignored build output. Each harness keeps
its own isolated data directory (CBM SQLite cache, `ui-state.json`,
`communities.json`): `$DSH_PROFILE_DIR/data/breadboard/` for DSH,
`${PLUGIN_DATA}` for Antigravity, and `${XDG_DATA_HOME:-~/.local/share}/opencode/breadboard`
(overridable via `BREADBOARD_OPENCODE_DATA_DIR` or `options.dataDir`) for OpenCode.

## Manual smoke test

1. `bun run verify`, then rebuild and restart (or reload) DSH.
2. Open the **Breadboard** tab in a git-backed workspace. Confirm the rails in
   stable order, subdir sections, labels on the left, community-colored square
   pins on the right (degree-sized), dashed orphans, and no `node:fs`-style
   pseudo-file pins.
3. Click a pin. The Active Node Bar appears and cyan outgoing / amber incoming
   jumper wires, each ending in a solid target dot (split cyan/amber when both
   directions land on the same pin), are drawn over the rails; selected pins get a
   row fill and the active pin's row gets a brand outline. While anything is
   selected, unselected pins and their inline symbols mute, except direct wire
   neighbors; hovering or focusing an unrelated pin restores it. `Ctrl+Click` a
   second pin to compare, `Ctrl+Click` again to remove it, and click empty canvas
   to clear.
4. Wheel scrolls vertically, `Shift+Wheel` horizontally, and `Ctrl+Wheel` zooms
   around the pointer. Exercise `−`, `100%`, `+` and `Fit` in the status bar,
   including the 10% and 250% clamps.
5. Hover the copy icon next to the active file name (tooltip **Copy path**), click
   it, and paste; the copied text is workspace-relative.
6. Double-click a pin. Its symbols render inline beneath it; confirm the rows are
   declarations only (`Variable`, file/module container nodes, and markdown
   section nodes are excluded by default) and that each symbol marker lines up
   in the same right-hand slot as the file pin's marker. Double-click the pin
   again to collapse it.
7. Select a pin and use the Active Node Bar's **Expand / Collapse** toggle: it
   renders the symbols inline beneath the still-selectable file row (wires stay
   anchored to its marker) and removes them again. Collapsing a symbol's parent
   selects that parent file. **Collapse All** in the Top Bar clears every expanded
   pin and, when symbols were selected, selects their parent file(s).
8. Expand a file and click a symbol row. The symbol becomes selected and its
   incident declaration edges draw at the symbol marker. `Ctrl+Click` another
   symbol to add it. Owner classes expand/collapse their nested member rows via
   double-click or their disclosure caret (`▸`/`▾`). A remote symbol whose row
   is visible draws symbol-to-symbol; if its file is collapsed, its symbol row
   is capped, or its section/rail is folded/hidden, one wire aggregates onto the
   file pin or `+` anchor with a count. Inferred edges are dashed. Use **Expand
   connected** / **Collapse connected** in the Active Node Bar or context menu
   to reveal and expand connected targets; right-click a symbol and choose
   **Preview** to open its parent file at that symbol's source line. Click the
   file row to return to file-level wires.
9. Right-click a pin. The menu appears at the pointer, stays inside the panel,
   disables actions that do not apply, and closes on Escape or an outside click.
   Exercise **Copy filepath**, **Expand**, **Collapse**, **Select children**,
   **Expand connected** / **Collapse connected**, **Focus**, **Isolate** *(Map
   mode)*, and **Preview** (the file opens in a DSH preview tab).
10. With a pin selected, click **Preview** in the Active Node Bar: the file opens
    in a DSH preview tab beside Breadboard, not in place of it. With a symbol
    selected, Preview opens at that symbol's source line and the preview highlights
    it; a file-only selection opens without a line. **Copy** keeps the
    workspace-relative path.
11. Drag a rail by its header: a brand insertion line appears before/after the
    target rail; drop to reorder. Drag a pin by its row within its own section
    (cross-section drops are refused). Reorder a rail and a pin, then click
    **Refresh**, close/reopen the tab, and reload DSH; the order must survive.
12. Drag a rail's right edge to widen it to two or three file columns. The header
    spans the columns and each section fills column-major; a 7-file section with
    two columns must show four rows on the left and three on the right. The `2×` /
    `3×` badge reflects the width. Pin dragging must still work at any column
    count, and the width must survive a reload. Drag back to one column.
13. Fold a subfolder section with its `−` control: the header remains with a file
    count and `+`. Select a visible pin that links into the folded section; its
    edges must aggregate onto the section `+` as one counted wire instead of
    disappearing. Click `+` to unfold; folding a section that contains the active
    pin must clear that selection first. Then use the rail header's **Collapse**
    toggle: every subfolder section in that rail folds at once and the toggle
    reads **Expand**; clicking it unfolds them all. Root-level files stay
    visible, a rail with only root files has no toggle, and both actions persist
    across a reload.
14. Click **Hide** on a rail: it collapses into a narrow gutter of stacked `+`
    chips; consecutive hidden rails stay in one gutter. Select a visible pin that
    links into a hidden rail; its edges must aggregate onto that rail's `+` with a
    count. Click the `+` to restore the rail at its old order slot, and reload to
    confirm the hidden set persists. Hiding the rail containing the active pin
    clears the selection.
15. Expand a few pins (and an owner class), use **Collapse All**, reorder, then
    reload DSH; the saved expansion and order must come back. Corrupt or delete
    `.../ui-state.json` and reload: the canvas falls back to the deterministic
    default state instead of failing. Existing version-1 or version-2 files
    migrate cleanly to version 3 with defaults for columns, folds, hidden rails,
    `symbolStates`, and `lens`.
16. Click **Refresh**. The canvas stays visible with an indexing banner;
    selection and node expansion state survive for files that still exist. Switch
    workspace and confirm the canvas and viewport reset and the other workspace's
    saved layout/expansion loads.
17. Switch to **Diff** in a Git workspace with staged, unstaged and untracked
    changes. Confirm additions are green, modifications red, deletions hollow
    dashed red and unchanged pins muted grey; the status bar shows `+A ~M -D` and
    `HEAD → working tree`. Non-code changes (docs, configs) appear as symbol-less
    pins; renamed files appear as a deleted old path plus an added new path.
    Expand a modified or added file and confirm symbol markers reflect their
    hunk-attributed Git status (green for added, red for modified, muted grey
    for unchanged) and that selecting a symbol updates the Active Node Bar's
    status badge and marker. Hide a rail or fold a section
    containing changes: its collapsed `+` carries a status-colored cue (counts
    for a folded section) that clears when it is opened.
18. Choose **Last commit**, then **Custom range…** and pick an older Base commit
    and a newer Target commit (or `Working tree`) from the two searchable commit
    comboboxes. Confirm the canvas updates, deleted pins cannot be previewed,
    and selecting a pin still draws its current wires.
19. Switch to a non-git workspace and confirm **Diff** is disabled with a guard
    tooltip. In a Git workspace, commit a change, click **Refresh**, and confirm
    the index syncs and the diff recomputes. Reorder/fold in Diff, switch to Map
    and back, then reload; the two layouts must persist independently.
20. Select a pin or symbol and click **Focus**: dimmed pins and empty
    sections/rails hide, wires stay frozen on the violet seed, and the Focus bar
    shows `showing X of Y files`. Click a connected visible node to inspect it,
    click **Refocus here**, verify **← Back** steps back, and exit with **Exit
    Focus** or `Esc`.
21. Click inside the Breadboard pane and press `/` or `Ctrl+F` (or click the Top
    Bar search button). Type a file or symbol query, filter with `All · Folders
    · Files · Symbols` (or `@`), press `Enter` to enter the Stage 2 pill, step
    with `n`/`Shift+N` (confirming ephemeral peek restores collapsed containers
    when stepping away), press `c` with an active pin to center it, and dismiss
    with `Esc`.
22. In **Map** mode, open the bottom-right **Community Legend** pill. Switch
    between `Coupling` (adjusting resolution presets/`γ`), `Role`, `Recency`
    (adjusting band count), and `Off`. Click a community row (or the Active Node
    Bar community badge) to isolate it in color while others turn hollow grey,
    then clear isolation. Reload DSH and confirm the lens preference persists.
23. Run `/breadboard status` and `/breadboard refresh`; call `breadboard_index`,
    `breadboard_graph_summary`, `breadboard_save_community_scheme`, and
    `breadboard_manage_community_schemes` from chat. Confirm a saved custom
    scheme auto-activates and live-syncs into the Legend, shows staleness cues
    and 1-click **Refresh** after workspace drift, and can be deleted inline.
    Confirm the Plugins page lists bundle `dsh-breadboard-graph` with the
    **Breadboard** title.

Plugin data, including the isolated CBM SQLite cache, `ui-state.json`, and
`communities.json`, is stored under
`$DSH_PROFILE_DIR/data/breadboard/<workspace-key>/` and survives renames of the
package identity.

Diff overlays always use the current AST index: symbols and wires reflect the
indexed working tree, not the historical `base`/`target` revision (and
working-tree Diff requests automatically re-index when changed code files drift
from CBM's `file_hashes`). Expanded symbols reflect hunk-attributed `added`,
`modified`, and `unchanged` status using CBM line spans and zero-context Git
hunks (deleted symbols are omitted, matching Git and IDE outline conventions). A
comparison with more than 2,000 changed files is truncated and marked in the
diff bar.
