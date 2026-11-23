# Breadboard — DeepSeek Harness Codebase Visualizer

Breadboard is a workspace-agnostic DeepSeek Harness (DSH) plugin that visualizes any codebase as a **vertically aligned electronic breadboard**, powered by an automatically managed [Graphify](https://github.com/safishamsi/graphify) index.

Instead of circular force-directed hairballs that waste vertical space and force constant zoom/pan, Breadboard maps directories to **vertical rails**, files/symbols to **equally spaced pins**, and dependencies to **on-demand directed jumper wires** — tailored to DSH’s portrait right-side panel.

---

## 1. Core Design & UX Contract

### Visual Model
- **Default granularity:** Top-level directories = **vertical rails**; subdirectories = inline **section headers** inside a rail; files = **pins**.
- **Order stability:** Deterministic default order (matching `graph_folder_view.py`’s clean root-first / alphabetical ordering) to preserve spatial memory across sessions. Manual drag-and-drop reordering (rails, and pins inside their path-derived section) persists per graph. Popularity sorting is intentionally deferred: degree sizing already surfaces popularity without moving anything.
- **Pin encoding:**
  - **Color:** Community color in `Map` graphs; Git diff status (`A` green, `M` red, `D` hollow dashed red, unchanged muted grey) in `Diff` graphs.
  - **Size:** Normalized connection degree (clamped so god-nodes preserve uniform vertical spacing).
  - **Orphans:** Hollow/dotted outline with muted opacity.
- **Directed wires (shown only for selected nodes):**
  - Rendered as curved SVG jumper-wire arcs over the DOM rails, ending in a solid dot at the target (half cyan/amber when both directions land there).
  - **Fixed binary direction colors** (outgoing = blue/cyan, incoming = amber/orange); the color, not an arrowhead, keeps direction readable even when the remote endpoint is off-screen.

### Surfaces inside DSH
1. **Right Side-Panel Tab (`sidebar.right.pane.tab`, kind `breadboard`)**:
   - Lives inside every chat session alongside the conversation — no need to open the main panel to view or switch graphs.
   - Triggered from the right-sidebar Guide (`+`) or via `/breadboard` in chat.
   - **Top Bar:** Active graph name (quick-switcher dropdown) · Collapse All · Refresh · Manage Graphs.
   - **Canvas:** Breadboard rails + SVG jumper wires.
   - **Active Node Bar** *(tracks last selected node when ≥1 node selected)*: node info, community/status badge, in/out degree, Copy filepath, Expand / Collapse, Open in DSH preview.
   - **Status Bar:** Node stats (total / files / symbols; in Diff mode `+A ~M -D` + git range) · Graphify sync badge · Zoom controls (`- 100% + Fit`).
2. **Main Plugin Manager (`sidebar.panellist` + main panel)** *(Phase 5)*:
   - Unified graph list (`Map` / `Diff` badges + filter pills), active indicator, git-unavailable guard.
   - Create from prompt (LLM), create Diff graph, duplicate, edit instructions/spec, delete, refresh index.

### Interaction Contract
- `Click` node → select single node (becomes active node).
- `Ctrl + Click` node → toggle multi-selection (latest added becomes active node).
- `Click` empty canvas → deselect all.
- `Double-click` node → toggle **Expand** (symbols dissolve inline beneath the file row).
- `Right-click` node → context menu: Copy filepath · Expand · Collapse · Preview.
- `Right-click` symbol → Preview (opens the parent file at the symbol's source line).
  - *State rule:* Each node’s expansion state is mutually exclusive (`collapsed | expanded`). **Collapse All** resets it. Expanded symbols render inline beneath the file row, which stays selectable and anchored for its wires, and each symbol marker uses the same right-hand pin slot as its file. Only declaration nodes are listed: Graphify’s `rationale` annotations and file-level container nodes are projection-only and stay in the raw graph.
- **Navigation (spreadsheet conventions):**
  - `Wheel` → scroll vertically
  - `Shift + Wheel` → scroll horizontally
  - `Ctrl + Wheel` → zoom canvas (intercepted inside canvas with `{ passive: false }`; reset/fit in status bar).

---

## 2. Managed Graphify Engine & Storage

- **Zero user Graphify commands:** The Host automatically locates Python + `graphify` (`uv` tool / binary shebang / `python3`), runs deterministic **directed** AST extraction + Louvain clustering (`directed=True`) on first open, and watches `.git/HEAD` (and active ref) to run silent background refreshes after commits/checkouts — never modifying `.git/hooks`.
- **Clean target repos:** All cached indices, Graphify AST caches (`cache_root`), custom graph recipes, and persisted UI states live in DSH’s plugin storage directory (`$DSH_PROFILE_DIR/data/breadboard/<workspace-hash>/`), keeping `git status` untouched in every workspace.
- **Two graph kinds:**
  - **`Map`:** Structural / architectural view with community or custom-category colors.
  - **`Diff`:** Git comparison overlay (`HEAD → working tree` or `base..target`) with AST refresh for newly committed files; unavailable in non-git workspaces.
- **LLM-parameterized custom graphs (Recipes):**
  - Ships with a locked **Standard** `Map` graph (duplicatable).
  - Custom graphs are declarative **Graph Recipes** evaluated over the real Graphify graph (scoping globs / N-hop blast radius, Graphify extraction/clustering params, custom LLM category/layer classification, custom rail axis such as Architectural Layers, Hop Distance, Entrypoint-to-Core, Coupling/Cycles, Test-to-Code, Docs-to-Code).
  - Host registers Agent Tools so the LLM inspects the real Graphify topology and creates/updates validated recipes without hallucinating nodes or edges.

---

## 3. Tech Stack

- **Host (`src/host/` → `dist/index.js`):** TypeScript compiled with esbuild to Node ESM. Uses Cordis `connection.rpc` (`/api` interceptor for `breadboard/*`), `commands`, `tools`, `workingDirectory`, and a self-contained Python helper (`scripts/graphify_index.py`) calling `graphify` APIs directly.
- **Client (`src/client/` → `dist/client.js`):** TypeScript + TSX bundled with esbuild into DSH’s `window.__ModuleLoader__.load` format, using DSH’s injected `React` and `--dsw-alias-*` theme tokens exclusively (no imports of internal DSH UI packages).
- **Graph Rendering:** Hybrid HTML/CSS flex rails + single `pointer-events: none` SVG Bézier wire overlay.

---

## 4. Phased Build Roadmap

1. **Phase 1 — Plugin Shell + Managed Graphify Engine (AST)** *(Done)*
   - DSH plugin package (`dsh-breadboard-graph`), build pipeline, right-sidebar tab registration, `/breadboard` command, Host RPC + `breadboard_index` tool.
   - Auto-detected Python/Graphify runner with `directed=True`, external plugin data storage, `.git/HEAD` watcher, and initial folder/file/edge projection.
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
   - **3D (done):** Symbol-level connections. Graphify already carries symbol-to-symbol `links`; the projection now exposes the filtered declaration edges alongside the file pairs.
     - Expanding a file reveals its symbols but leaves the file-level wires unchanged. Selecting a file row shows file wires; selecting a symbol row switches to symbol wires. There is no file→all-symbols fan-out toggle: expansion never silently re-points wires, and the symbol row is the explicit drill-down.
     - Symbols are selectable (`Ctrl+Click` for multiple). Only one selection kind is active at a time; a file click clears symbols and a symbol click clears files.
     - A visible remote symbol row draws symbol-to-symbol. A collapsed file, capped symbol row, folded section, or hidden rail aggregates to its file pin or hidden `+` anchor — one wire per remote file/anchor with a count. Inferred edges are dashed; extracted/unknown are solid. The wire fan-out keeps the existing cap and reports hidden links.
     - The Active Node Bar shows the active symbol's name, kind, parent file and symbol degrees, retains file actions, and adds a compact **Connections** list for dense files grouped by remote file with relation counts; clicking a row reveals, unfolds, expands and selects the target file. This is the escape hatch when wires would become a hairball.
     - Project only workspace declaration-to-declaration dependency edges (`calls`, `uses`, `references`, `inherits`, `indirect_call`); exclude `contains`, `method`, `rationale_for`, and file import relations. `EXTRACTED`/`INFERRED` confidence is preserved.
     - Symbol-level wire routing uses symbol-row anchors, a selection kind, endpoint aggregation, and cap/overflow handling. Data volume is manageable; lazy per-file edge loading remains an option if payloads grow.
4. **Phase 4 — Diff Graphs** *(Done)*
   - **4A (done):** Host Git comparison engine. Resolved-SHA `git diff --name-status -z --no-renames --relative` over `HEAD → working tree` or `base..target`, plus untracked additions, an unborn-HEAD fallback, workspace-relative paths when the workspace is a repo subdirectory, rename-as-delete+add, structured errors, and a 2,000-file cap. Commands run through `execFile` with no shell and never modify the repository.
   - **4B (done):** Diff projection overlay. Every pin gets `added | modified | deleted | unchanged`; changed paths missing from the AST index (deleted files, docs/configs, files added after the last index) become symbol-less pins. Rail/section ordering stays deterministic and stats are recomputed. Diff layout persists separately under graph id `diff`; `ui-state` stays version 2.
   - **4C (done):** UI: Map/Diff switch, `Working tree` / `Last commit` / `Custom range…` controls, `A` green / `M` red / `D` hollow dashed red / unchanged muted grey file pins, `+A ~M -D` plus range in the status bar, Active Node Bar status badge, deleted-file Preview guard, truncation warning, and non-git/invalid-revision guards. Symbol rows stay neutral in Diff view (Git status is file-level; no hunk-to-symbol map), and selecting a symbol in a modified file shows that caveat explicitly. Hidden rails and folded sections aggregate their changed files onto the collapsed `+` as a status-colored border plus an A/M/D micro-bar or compact counts, clearing when the rail/section is opened. Post-commit refresh reuses the existing HEAD watcher and stale auto-index; each state request recomputes the comparison. Overlays always reflect the current AST index, not a historical checkout; live working-tree auto-refresh remains Phase 6.
5. **Phase 5 — Multi-Graph Manager + LLM Custom Graphs** *(Next)*
   - Main Panel (`sidebar.panellist`) with unified graph list, duplicate/edit/delete, active graph sync with side view.
   - Graph Recipe engine (custom scopes, rail axes, category classifications, Graphify params) + Host LLM tools + optional semantic doc enrichment.
6. **Phase 6 — Polish**
   - Hover wire previews, search/filter bar, off-screen wire jump indicators, keyboard shortcuts, and debounced working-tree diff auto-refresh.

---

## Deferred by design

- **Popularity sorting modes (left / middle / right):** intentionally not planned. Deterministic order plus manual reordering preserves spatial memory; a live popularity mode would reshuffle on every index and compete with manual order. Degree sizing already surfaces popularity without moving anything. If revisited, make it a one-shot **Arrange by popularity** action with an explicit **Reset order**, never a persistent mode.
