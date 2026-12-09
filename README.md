# dsh-breadboard-graph (Breadboard)

A DeepSeek Harness plugin that visualizes a workspace codebase as a vertical
electronic breadboard: top-level directories are rails, files are pins, and
dependencies are directed jumper wires drawn on selection. The graph comes from
a managed [codebase-memory-mcp (CBM)](https://github.com/DeusData/codebase-memory-mcp)
index, so no manual CBM setup is required beyond having the binary installed. Pins
expand inline to show selectable symbols,
with a right-click menu, Collapse All, and DSH preview.
Selecting a symbol draws symbol-level wires; inferred edges are dashed. Long rails
can be widened into file columns; subfolder sections fold individually or all at
once from the rail header, and rails hide into compact `+` anchors. Rail and pin
order, column counts, folds and hidden rails persist per workspace and graph. A
**Map / Diff** switch overlays Git status on the same canvas
(`HEAD → working tree` or a custom `base..target` range): additions are green,
modifications red, deletions hollow dashed red, and unchanged pins muted grey,
with `+A ~M -D` and the range in the status bar.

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
`breadboard`, the command is `/breadboard`, and the agent tool is
`breadboard_index`.

The unscoped npm name `dsh-breadboard` is deliberately not used: an unrelated
embedded-hardware DSH plugin already publishes as `@noob-stupid/dsh-breadboard`.
The `-graph` qualifier keeps the Breadboard brand while making this plugin's
identity unambiguous.

## Install locally

The package is `private: true` and is meant to be linked from a checkout:

```sh
dsh plugin --profile web add /path/to/breadboard
```

or, with the agent's `plugin_manager`, install the absolute package directory as
a bundle. DSH appends `dsh-breadboard-graph` to the profile's bundle list because
the manifest declares `dsh.bundle`.

Restart `dsh web` (or let HMR recompose) and open the Breadboard tab from the
right sidebar, or run `/breadboard` in a session.

## Develop

```sh
bun run hooks:install   # once per clone: pre-commit build check
bun test                # geometry, layout, symbol-wire, selection, preview, projection, diff and UI-state tests
bun run build           # dist/index.js + dist/client.js
bun run verify          # tests + build + artifact and identity assertions
```

`dist/` is gitignored and loaded live through the profile's `link:` dependency.
The pre-commit hook and CI only prove that the bundle builds; they do not prove
that the tab renders or that CBM indexing works.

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
   symbol to add it. A remote symbol whose row is visible draws symbol-to-symbol;
   if its file is collapsed, its symbol row is capped, or its section/rail is
   folded/hidden, one wire aggregates onto the file pin or `+` anchor with a
   count. Inferred edges are dashed. Right-click a symbol and choose **Preview**
   to open its parent file at that symbol's source line. Click the file row to
   return to file-level wires. Use the Active Node Bar **Connections** list to
   reveal/unfold/expand a dense target file.
9. Right-click a pin. The menu appears at the pointer, stays inside the panel,
   disables actions that do not apply, and closes on Escape or an outside click.
   Exercise **Copy filepath**, **Expand**, **Collapse**, and **Preview** (the file
   opens in a DSH preview tab).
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
15. Expand a few pins, use **Collapse All**, reorder, then reload DSH; the saved
    expansion and order must come back. Corrupt or delete
    `.../ui-state.json` and reload: the canvas falls back to the deterministic
    default state instead of failing. An existing version-1 file migrates to
    version 2 with default columns, folds and hidden rails.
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
18. Choose **Last commit**, then **Custom range…** and enter `HEAD~1..HEAD`.
    Confirm the canvas updates; an invalid revision shows a recoverable error card.
    Confirm a deleted pin cannot be previewed and that selecting a pin still draws
    its current wires.
19. Switch to a non-git workspace and confirm **Diff** is disabled with a guard
    tooltip. In a Git workspace, commit a change, click **Refresh**, and confirm
    the index syncs and the diff recomputes. Reorder/fold in Diff, switch to Map
    and back, then reload; the two layouts must persist independently.
20. Run `/breadboard status` and `/breadboard refresh`; call the
    `breadboard_index` tool with `status` and `refresh`; confirm the Plugins page
    lists bundle `dsh-breadboard-graph` with the **Breadboard** title.

Plugin data, including the isolated CBM SQLite cache and `ui-state.json`, is stored under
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
