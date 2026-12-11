# Breadboard — Codebase Visualizer

Breadboard visualizes any codebase as a **vertically aligned electronic breadboard**, powered by an automatically managed [codebase-memory-mcp (CBM)](https://github.com/DeusData/codebase-memory-mcp) index. It currently ships as a workspace-agnostic DeepSeek Harness (DSH) right-sidebar plugin, designed to stay self-contained in a single portrait side panel so the core can extend to additional desktop coding harnesses.

Instead of circular force-directed hairballs that waste vertical space and force constant zoom/pan, Breadboard maps directories to **vertical rails**, files/symbols to **equally spaced pins**, and dependencies to **on-demand directed jumper wires** — tailored to a portrait side panel alongside an AI coding session.

---

## 1. Core Design & UX Contract

### Visual Model
- **Default granularity:** Top-level directories = **vertical rails**; subdirectories = inline **section headers** inside a rail; files = **pins**.
- **Order stability:** Deterministic root-first / alphabetical default ordering preserves spatial memory across sessions. Manual drag-and-drop reordering (rails, and pins inside their path-derived section) persists per graph.
- **Pin encoding:**
  - **Color:** Active Community Lens color in `Map` graphs (`Coupling` via deterministic Leiden with tunable resolution, `Role` topology, `Recency` thermal Git heatmap with 2–6 adaptive timeframes, or `Off` monochrome); Git diff status (`A` green, `M` red, `D` hollow dashed red, unchanged muted grey) in `Diff` graphs.
  - **Size:** Normalized connection degree (clamped so god-nodes preserve uniform vertical spacing).
  - **Orphans:** Hollow/dotted outline with muted opacity.
- **Directed wires (shown only for selected nodes):**
  - Rendered as curved SVG jumper-wire arcs over the DOM rails, ending in a solid dot at the target (half cyan/amber when both directions land there).
  - **Fixed binary direction colors** (outgoing = blue/cyan, incoming = amber/orange); the color, not an arrowhead, keeps direction readable even when the remote endpoint is off-screen.

### Surface (Single Self-Contained Side Panel)
Everything lives inside one side-panel tab — no separate main-panel manager or secondary sidebar surface — keeping the UI compact and reducing coupling to any one host harness.

- **Right Side-Panel Tab (`sidebar.right.pane.tab`, kind `breadboard` in DSH)**:
  - Lives inside every chat session alongside the conversation, triggered from the right-sidebar Guide (`+`) or via `/breadboard` in chat.
  - **Top Bar:** Active graph title (`Standard`) · `Map / Diff` view switch · CBM sync badge · Search button (`/` or `Ctrl+F`) · Collapse All · Refresh (replaced by a violet `Exit Focus` pill in Focus mode).
  - **Diff Bar** *(in Diff mode)*: `Working tree` / `Last commit` / `Custom range…` presets, with searchable `older → newer` commit comboboxes in Custom mode.
  - **Focus Bar** *(in Focus mode)*: `← Back` history, clickable focus target (centers on canvas), and `showing X of Y files` counter.
  - **Canvas:** Breadboard rails + SVG jumper wires + floating Search overlay + bottom-right Community Legend & Lenses pill *(Map mode)*.
  - **Active Node Bar** *(tracks last selected node when ≥1 node selected)*: clickable node title & Center icon (`c`), community/status badge, in/out degree, Copy filepath, Expand / Collapse, Expand/Collapse connected, Focus / Refocus here, Open in preview.
  - **Status Bar:** CBM sync status · graph stats (`files · symbols`, `wires · orphans`; in Diff mode `+A ~M -D` + git range; full totals in hover tooltip) · Zoom controls (`− 100% + Fit`).

### Interaction Contract
- `Click` node → select single node (becomes active node).
- `Ctrl + Click` node → toggle multi-selection (latest added becomes active node).
- `Click` empty canvas → deselect all.
- `Double-click` node (or click its `▸`/`▾` disclosure caret) → toggle **Expand** (symbols dissolve inline beneath the file row; owner classes toggle their member rows the same way).
- `Right-click` node → context menu: Copy filepath · Expand · Collapse · Select children · Expand connected / Collapse connected · Focus (or Refocus here / Exit Focus) · Isolate `"<community>"` / Show all communities *(Map mode)* · Preview (`Select children` auto-expands when collapsed and selects direct top-level symbols; `Expand connected` reveals hidden rails/folded sections and expands connected files one level, flipping to `Collapse connected` once all connected files are visible and expanded).
- **Community Legend & Lenses (complementary overlay on `Map` + `Focus`):** Explicit toggle pill docked in the bottom-right corner of the canvas (hidden in `Diff` mode; never opens accidentally on hover). Opens an upward popover to switch built-in lenses (`Coupling` with `Coarse / Balanced / Fine` presets + fine `γ` Leiden resolution stepper `0.4–2.5`, `Role` structural topology, `Recency` thermal Git modification heatmap with `2–6` adaptive non-splitting timeframe bands + `Uncommitted`, or `Off` monochrome) as well as **AI-created Custom Community Schemes** saved per workspace in `communities.json` (via Host Agent Tools `breadboard_graph_summary`, `breadboard_save_community_scheme`, and `breadboard_manage_community_schemes`). Saved schemes auto-activate on save, stay live-synced with the open side panel, support inline deletion in the Legend, and flag staleness honestly (new/removed files, new commits, or re-index drift) with a 1-click **`Refresh`** button that re-sends the scheme's saved prompt + change summary straight to the active DSH session (falling back to clipboard copy if unavailable). Active lens preference persists sparsely in `ui-state.json`. Clicking one or more community rows (or the Active Node Bar community badge / pin context menu) isolates those community(ies) ephemerally: isolated pins & symbols stay in full color while all other markers turn quiet hollow grey without affecting selection, wires, layout, or Focus mode; inside Focus mode, Legend counts scope to the visible focused slice, and layered `Esc` closes the Legend popover before exiting Focus mode.
- `Right-click` symbol → Expand connected / Collapse connected (stateless toggle revealing connected remote files, hidden rails, folded sections, and connected owner classes to the lowest level; switches to Collapse connected only when all connected targets are already expanded) · Focus (or Refocus here / Exit Focus) · Preview (opens the parent file at the symbol's source line); owner symbols also offer Expand · Collapse · Select children (auto-expands when collapsed and selects direct members).
- **Focus mode (ephemeral):** Enter from the Active Node Bar or pin/symbol context menu to hide all dimmed pins, dimmed symbols (preserving parent symbols of non-muted members), empty sections, and empty rails while keeping active hidden-rail / folded-section `+` wire anchors and shrinking rail columns to fit. Top Bar replaces `Collapse All`/`Refresh` with a violet **`Exit Focus`** pill (`Esc` also exits), paired with a slim Focus status strip (`← Back` history, focus target, `showing X of Y files`) and a subtle canvas border/dot-grid cue. Wires stay frozen on the focus seed(s) (violet outline); clicking any visible node inspects it in the Active Node Bar (brand-blue outline, Copy/Preview enabled) and offers **`Refocus here`** to walk hop-by-hop with `← Back` history. Expanding/collapsing non-seed-ancestor files/classes, revealing hidden `+` anchors, and `Expand/Collapse connected` on the focus seed stay active inside Focus mode while drag-reorder, rail hide/resize, and section folding stay disabled.
  - *State rule:* Each node’s expansion state is mutually exclusive (`collapsed | expanded`). **Collapse All** resets it. Expanded symbols render inline beneath the file row, which stays selectable and anchored for its wires, and each symbol marker uses the same right-hand pin slot as its file. Standard Map graphs cover code files only and list callable/type declarations (`Function`, `Method`, `Class`, `Interface`, `Type`, etc.); `Variable`, container (`File`/`Module`), and doc (`Section`) nodes stay out of expanded symbol rows while remaining in the raw CBM SQLite graph.
- **Graph search (ephemeral, non-destructive):** Trigger with `/`, `Ctrl+F`/`Cmd+F` (intercepted only while focus is inside the Breadboard pane so DSH chat and Chrome find outside Breadboard remain untouched), or the Top Bar search button. Two-stage floating overlay:
  - *Stage 1 (typing):* Instant client-side smart matching (exact, prefix, camelCase/word-boundary, path/qualified-name, and multi-token queries) across folders (rails & subfolder sections), files, and symbols with `All · Folders · Files · Symbols` filter chips (plus `@` symbol prefix shortcut), distinct visual cues per kind (folder/rail icons, live community/diff pin markers, compact symbol kind chips), inline `<mark>` highlights on visible canvas labels, and numeric match badges on collapsed containers (hidden rail `+` chips, folded section headers, collapsed pins, collapsed owner classes). `↑`/`↓` live-peek & pan candidates; plain `Click` or `Enter` collapses into the Stage 2 pill at that search cursor without altering selection; `Ctrl+Click` / `Ctrl+Enter` deliberately adds/toggles a file or symbol in multi-selection (promoting only its container reveal).
  - *Stage 2 (canvas pill):* Slim 1-line floating pill (`query  i/N  ‹ ›  ×`). `n` / `Shift+N` step across matches with a separate gold search cursor and **ephemeral peek** (temporarily opening hidden rails, folded sections, collapsed files/classes without touching persisted `ui-state.json`, snapping back when moving on or closing). `Enter` deliberately selects (or inspects in Focus mode / permanently reveals a folder); `Ctrl+Enter` adds/toggles multi-selection; `/` reopens the dropdown; layered `Esc` dismisses search before exiting Focus mode. Inside Focus mode, search scopes to the active focused slice with an *"N more outside Focus"* action to exit Focus while keeping the query.
- **Navigation (spreadsheet conventions):**
  - `Wheel` → scroll vertically
  - `Shift + Wheel` → scroll horizontally
  - `Ctrl + Wheel` → zoom canvas (intercepted inside canvas with `{ passive: false }`; reset/fit in status bar).
  - `c` (or click the **Center** icon / active node title in the Active Node Bar, or the target name in the Focus bar) → smoothly pan to center the active pin/symbol (or focus seed) at the current zoom with a brief arrival pulse.

---

## 2. Managed CBM Engine & Storage

- **Zero user CBM commands:** The Host automatically locates the `codebase-memory-mcp` binary (`CBM_BIN` / `PATH` / `~/.local/bin`), runs `codebase-memory-mcp cli index_repository` on first open, reads the resulting SQLite graph (`node:sqlite` in DSH / `bun:sqlite` in tests), runs deterministic Leiden community clustering in TypeScript, and watches `.git/HEAD` (and active ref) to run silent background refreshes after commits/checkouts — never modifying `.git/hooks`.
- **Clean target repos:** All CBM SQLite caches (`CBM_CACHE_DIR`), persisted UI states (`ui-state.json`), and saved AI custom community schemes (`communities.json`) live in the host’s plugin storage directory (`$DSH_PROFILE_DIR/data/breadboard/<workspace-hash>/` in DSH), keeping `git status` untouched in every workspace.
- **Two graph views:**
  - **`Map`:** Structural / architectural view (code files only by default) with switchable Community Lenses (Leiden coupling, topology role, Git recency heatmap, monochrome, or custom AI schemes).
  - **`Diff`:** Git comparison overlay (`HEAD → working tree` or `base..target`) layered over the current CBM projection; unavailable in non-git workspaces.
- **Community Lenses & AI Custom Community Schemes:**
  - Built-in lenses (`Coupling`, `Role`, `Recency`, `Off`) and AI-authored custom community schemes live inside the same side panel via the Community Legend popover — replacing the need for a separate multi-graph manager.
  - Host registers Agent Tools (`breadboard_index`, `breadboard_graph_summary`, `breadboard_save_community_scheme`, `breadboard_manage_community_schemes`) so the LLM inspects the real CBM graph and creates, updates, activates, or deletes validated custom community schemes without hallucinating file paths, with honest staleness tracking and 1-click Refresh.

---

## 3. Tech Stack

- **Core (`src/shared/` + engine modules in `src/host/`):** Harness-agnostic TypeScript for CBM indexing, SQLite graph projection, Git diff/recency overlays, deterministic Leiden clustering, built-in & custom community lenses, and canvas layout/wire geometry.
- **DSH Host Adapter (`src/host/index.ts` → `dist/index.js`):** Compiled with Bun to zero-dependency Node ESM. Uses Cordis `connection.fetch` (`/api/breadboard`), `commands`, `tools`, `workingDirectory`, the `codebase-memory-mcp` CLI binary, and built-in `node:sqlite` (with a `bun:sqlite` shim for `bun test`).
- **DSH Client Adapter (`src/client/` → `dist/client.js`):** TypeScript + TSX bundled with esbuild into DSH’s `window.__ModuleLoader__.load` format, using DSH’s injected `React` and `--dsw-alias-*` theme tokens exclusively (no imports of internal DSH UI packages).
- **Graph Rendering:** Hybrid HTML/CSS flex rails + single `pointer-events: none` SVG Bézier wire overlay.

---

## 4. Phased Build Roadmap

1. **Phase 1 — Plugin Shell + Managed Index Engine** *(Done; migrated from Graphify to CBM)*
   - DSH plugin package (`dsh-breadboard-graph`), build pipeline, right-sidebar tab registration, `/breadboard` command, Host RPC + `breadboard_index` tool.
   - Auto-detected `codebase-memory-mcp` runner, SQLite projection + local deterministic clustering (originally Louvain, later upgraded to deterministic Leiden in `src/shared/leiden.ts`), external plugin data storage (`CBM_CACHE_DIR`), `.git/HEAD` watcher, and initial folder/file/edge projection.
   - Phase 1 side-panel tab displaying live indexing progress, environment diagnostics, projected rail/file summary, and status bar.
2. **Phase 2 — Core Breadboard Canvas (`Standard` Map Graph)** *(Done)*
   - Interactive vertical folder rails, subdir sections, community-colored & degree-sized pins, orphan cue.
   - SVG directed Bézier jumper wires (binary in/out colors + solid target dot) on selection (`Click` / `Ctrl+Click` / canvas deselect).
   - Spreadsheet scroll (`Wheel` / `Shift+Wheel`), `Ctrl+Wheel` zoom + status bar zoom controls, Top Bar, Active Node Bar, and Status Bar.
3. **Phase 3 — Canvas Interaction, Persistence & Layout** *(Done)*
   - **3A (done):** Node **Expand** (inline symbols beneath the file row, with symbol markers continuing the file pin's right-hand slot), double-click toggle, right-click context menu, **Collapse All**; Active Node Bar actions for Expand / Collapse, copy filepath and DSH preview tab.
   - **3B (done):** Drag-and-drop rail/pin reordering (pins only inside their own path-derived section) and per-graph persisted visual state (`railOrder`, `pinOrder`, `nodeStates`) in `<plugin-data>/<workspace-key>/ui-state.json`. The host owns a versioned envelope with atomic temp-file+rename writes, defensive sanitization, corrupt/future-version fallback and `getUiState`/`saveUiState` RPC; the client loads once per workspace+graph, serializes saves, and replays mutations made before load onto the saved state.
   - **3C (done):** Rail layout and visibility.
     - Each rail supports 1–3 file columns, set by dragging its right edge; the rail header spans all columns. Every unfolded section fills column-major (`rows = ceil(files / columns)`), using only `min(columns, files)` so tiny sections do not render empty columns. Three is a soft UI maximum; the layout model supports more.
     - Pin drag stays enabled at every column count. Pin order remains one linear per-section order; drops insert before/after in that order and the grid reflows. Folding or hiding only removes pins as drag targets.
     - Consecutive hidden rails collapse into a narrow in-place gutter of stacked `+` chips. Subfolder sections fold to their visible header plus a `+` control; root-level sections are not foldable. Each rail header adds one Expand/Collapse toggle that folds or unfolds every subfolder section in that rail in a single persisted mutation (rails with only root files show no toggle). Rail/section `+` controls are wire anchors: while a visible pin is selected, incident edges aggregate onto the hidden anchor as one wire with a count. Hiding/folding clears the active selection inside that rail/section.
     - `ui-state` schema v2 adds sparse `railColumns`, `hiddenRails`, and `foldedSections`; a version-1 file loads with defaults and is rewritten as v2.
   - **3D (done):** Symbol-level connections. CBM carries symbol-to-symbol dependency edges (`CALLS`, `CALL_REFERENCE`, `ASYNC_CALLS`, `HTTP_CALLS`, `USAGE`, `INHERITS`, `IMPLEMENTS`, etc.); the projection exposes the filtered declaration edges alongside the file pairs.
     - Expanding a file reveals its symbols but leaves the file-level wires unchanged. Selecting a file row shows file wires; selecting a symbol row switches to symbol wires. There is no file→all-symbols fan-out toggle: expansion never silently re-points wires, and the symbol row is the explicit drill-down.
     - Symbols are selectable (`Ctrl+Click` for multiple). Only one selection kind is active at a time; a file click clears symbols and a symbol click clears files.
     - A visible remote symbol row draws symbol-to-symbol. A collapsed file, capped symbol row, folded section, or hidden rail aggregates to its file pin or hidden `+` anchor — one wire per remote file/anchor with a count. Inferred edges are dashed; extracted/unknown are solid. The wire fan-out keeps the existing cap and reports hidden links.
     - The Active Node Bar shows the active symbol's name, kind, parent file and symbol degrees, retains file actions, and provides `Expand/Collapse connected` (alongside Focus mode in Phase 5) to cut through dense graphs without hairballs.
     - Project only workspace declaration-to-declaration dependency edges (`CALLS`, `CALL_REFERENCE`, `ASYNC_CALLS`, `HTTP_CALLS`, `USAGE`, `INHERITS`, `IMPLEMENTS`, etc.); exclude `DEFINES`, `CONTAINS_*`, `FILE_CHANGES_WITH`, `MENTIONS`, `REFERENCES_FILE`, and file `IMPORTS` from symbol wires (while still aggregating `IMPORTS` into file wires). Edge confidence maps numeric/heuristic CBM scores into `EXTRACTED`/`INFERRED`.
     - Symbol-level wire routing uses symbol-row anchors, a selection kind, endpoint aggregation, and cap/overflow handling. Data volume is manageable; lazy per-file edge loading remains an option if payloads grow.
4. **Phase 4 — Diff Graphs** *(Done)*
   - **4A (done):** Host Git comparison engine. Resolved-SHA `git diff --name-status -z --no-renames --relative` over `HEAD → working tree` or `base..target`, plus untracked additions, an unborn-HEAD fallback, workspace-relative paths when the workspace is a repo subdirectory, rename-as-delete+add, structured errors, and a 2,000-file cap. Commands run through `execFile` with no shell and never modify the repository.
   - **4B (done):** Diff projection overlay. Every pin gets `added | modified | deleted | unchanged`; changed paths missing from the AST index (deleted files, docs/configs, files added after the last index) become symbol-less pins. Rail/section ordering stays deterministic and stats are recomputed. Diff layout persists separately under graph id `diff`; `ui-state` stays version 2.
   - **4C (done):** UI: Map/Diff switch, `Working tree` / `Last commit` / `Custom range…` controls (with searchable `older → newer` commit comboboxes), `A` green / `M` red / `D` hollow dashed red / unchanged muted grey file pins, `+A ~M -D` plus range in the status bar, Active Node Bar status badge, deleted-file Preview guard, truncation warning, and non-git/invalid-revision guards. Expanded symbols in Diff view reflect hunk-attributed Git status using CBM's `start_line`..`end_line` spans + `git diff -U0 --diff-algorithm=histogram` (`added` green for symbols in added files or fully covered by pure-insertion hunks, `modified` red for overlapping edits/interior deletions or owners with changed members, `unchanged` muted grey; no ghost deleted symbols, matching Git/IDE outline conventions). Hidden rails and folded sections aggregate their changed files onto the collapsed `+` as a status-colored border plus an A/M/D micro-bar or compact counts, clearing when the rail/section is opened. Post-commit refresh reuses the existing HEAD watcher and stale auto-index; working-tree Diff requests also check CBM's `file_hashes` for changed code files and auto-refresh CBM when the working tree drifts from the cached index. Overlays always reflect the current AST index, not a historical checkout; live file-watcher working-tree auto-refresh remains Phase 6.
5. **Phase 5 — Focus, Search, Community Lenses & AI Custom Schemes** *(Done)*
   - Replaced the originally planned second sidebar panel / Graph Recipes manager so everything stays contained inside the single Breadboard side panel.
   - Nested owner-class member expansion, clickable disclosure carets, `Select children`, and `Expand/Collapse connected` across files and symbols.
   - **Focus mode** with frozen seed wires, hop-by-hop `Refocus here`, `← Back` history, and in-focus expand/collapse.
   - **Two-stage Graph Search** (`/`, `Ctrl+F`) with smart client-side matching, match badges on collapsed containers, Stage 2 pill (`n`/`Shift+N`) with non-destructive ephemeral peek, and **`Center` (`c`)** with arrival pulse.
   - **Community Legend & Lenses:** `Coupling` (deterministic Leiden with presets + fine `γ` resolution stepper), `Role` topology, `Recency` thermal Git heatmap (`2–6` adaptive bands + `Uncommitted`), `Off` monochrome, and ephemeral community isolation.
   - **AI Custom Community Schemes:** Persisted in `communities.json` via Host Agent Tools (`breadboard_graph_summary`, `breadboard_save_community_scheme`, `breadboard_manage_community_schemes`), auto-activating and live-syncing into the open panel with honest staleness detection and 1-click **`Refresh`**; `ui-state` schema upgraded to v3 (`symbolStates` + sparse `lens` preference, migrating v1/v2 cleanly).
6. **Phase 6 — Polish, Testing & Bug Fixes** *(Current)*
   - Stabilize the feature-complete panel through focused polishing, regression testing, and bug fixes.
   - Candidate polish ideas: hover wire previews, off-screen wire jump indicators, additional keyboard shortcuts (beyond `/`, `Ctrl+F`, `c`, `n`/`Shift+N`, `Esc`), and debounced working-tree diff auto-refresh.
7. **Phase 7 — Multi-Harness Support** *(Planned)*
   - Decouple Breadboard’s core engine and React canvas UI from DSH-specific host/client APIs (Cordis RPC, DSH CSS tokens, preview/session hooks) behind clean host and client adapter interfaces, keeping everything inside the same self-contained panel model (with an MCP server / local bridge where needed).
   - Extend support to additional desktop coding harnesses: **OpenCode**, **Antigravity**, **Claude**, and **Codex**.
