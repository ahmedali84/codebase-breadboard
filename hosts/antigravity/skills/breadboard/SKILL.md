---
name: breadboard
description: >-
  Open the Breadboard codebase visualizer in the right-side auxiliary pane,
  refresh or inspect its managed codebase-memory-mcp (CBM) index, and create or
  refresh custom colored community lenses for the active workspace.
---

# Breadboard Codebase Visualizer

Breadboard visualizes a workspace codebase as vertical folder rails, file/symbol pins, and directed jumper wires in Antigravity's right-side auxiliary pane (`aux_pane`).

## Opening Breadboard

Call the `open_breadboard` MCP tool (passing the active `workspacePath` when known) to open or update the Breadboard side-pane tab.

## Creating or Refreshing Custom Community Schemes

When the user asks to color, group, or organize the Breadboard graph by architectural layers, domains, ownership, or any custom grouping:

1. Call `breadboard_graph_summary` first with the workspace path so every file path is exact and verified against the indexed code graph (never invent file paths).
2. Group the indexed files into clean, distinct communities with readable labels and colors.
3. Call `breadboard_save_community_scheme` with:
   - `name`: short lens title shown in the Breadboard Legend
   - `prompt`: the user's grouping instructions so Breadboard's 1-click **Refresh** button can re-run it after workspace changes
   - `communities`: ordered array of `{ key, label, color, description }`
   - `assignments`: `{ "<workspace-relative-posix-path>": "<community-key>" }`
   - `id`: reuse the existing scheme `id` when refreshing an existing scheme in place
4. Use `breadboard_manage_community_schemes` to list, activate, or delete saved schemes or switch built-in lenses (`coupling`, `role`, `recency`, `off`).
