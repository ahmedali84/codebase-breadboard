# Breadboard — DeepSeek Harness Codebase Visualizer

Breadboard is a workspace-agnostic DeepSeek Harness (DSH) plugin that visualizes any codebase as a **vertically aligned electronic breadboard**, powered by an automatically managed [Graphify](https://github.com/safishamsi/graphify) index.

Instead of circular force-directed hairballs that waste vertical space and force constant zoom/pan, Breadboard maps directories to **vertical rails**, files/symbols to **equally spaced pins**, and dependencies to **on-demand directed jumper wires** — tailored to DSH’s portrait right-side panel.

---

## 1. Core Design & UX Contract

### Visual Model
- **Default granularity:** Top-level directories = **vertical rails**; subdirectories = inline **section headers** inside a rail; files = **pins**.
- **Order stability:** Deterministic default order (matching `graph_folder_view.py`’s clean root-first / alphabetical ordering) to preserve spatial memory across sessions. Optional popularity sorting (left / middle / right) and manual drag-and-drop reordering persist per graph.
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
   - **Active Node Bar** *(tracks last selected node when ≥1 node selected)*: node info, community/status badge, in/out degree, Copy filepath, Expand / Zoom / Collapse, Open in DSH preview / system editor (`xdg-open`).
   - **Status Bar:** Node stats (total / files / symbols; in Diff mode `+A ~M -D` + git range) · Graphify sync badge · Zoom controls (`- 100% + Fit`).
2. **Main Plugin Manager (`sidebar.panellist` + main panel)** *(Phase 5)*:
   - Unified graph list (`Map` / `Diff` badges + filter pills), active indicator, git-unavailable guard.
   - Create from prompt (LLM), create Diff graph, duplicate, edit instructions/spec, delete, refresh index.

### Interaction Contract
- `Click` node → select single node (becomes active node).
- `Ctrl + Click` node → toggle multi-selection (latest added becomes active node).
- `Click` empty canvas → deselect all.
- `Double-click` node → toggle **Expand** (opens child symbols/sub-nodes on a shared adjacent depth rail, stacking multiple expanded parents vertically with headers).
- `Right-click` node → context menu: Copy filepath · Expand (new rail) · Zoom (dissolve node in-place on the same rail) · Collapse · Open in editor.
  - *State rule:* Each node’s expansion state is mutually exclusive (`collapsed | expanded | zoomed`). **Collapse All** resets both.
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
2. **Phase 2 — Core Breadboard Canvas (`Standard` Map Graph)** *(Current)*
   - Interactive vertical folder rails, subdir sections, community-colored & degree-sized pins, orphan cue.
   - SVG directed Bézier jumper wires (binary in/out colors + solid target dot) on selection (`Click` / `Ctrl+Click` / canvas deselect).
   - Spreadsheet scroll (`Wheel` / `Shift+Wheel`), `Ctrl+Wheel` zoom + status bar zoom controls, Top Bar, Active Node Bar, and Status Bar.
3. **Phase 3 — Expand, Zoom, Context Menu & Persistence**
   - Node **Expand** (shared adjacent depth rail) and **Zoom** (in-place dissolution), right-click context menu, **Collapse All**.
   - Drag-and-drop rail/pin reordering, popularity sorting modes (left/middle/right), per-graph persisted visual state.
   - Active Node Bar actions: copy filepath, open in DSH preview tab, open in default system editor.
4. **Phase 4 — Diff Graphs**
   - Git diff overlay (`HEAD → working tree` & `base..target`), `A`/`M`/`D`/unchanged color scheme, AST refresh for post-index commits, diff stats in status bar, non-git workspace guard.
5. **Phase 5 — Multi-Graph Manager + LLM Custom Graphs**
   - Main Panel (`sidebar.panellist`) with unified graph list, duplicate/edit/delete, active graph sync with side view.
   - Graph Recipe engine (custom scopes, rail axes, category classifications, Graphify params) + Host LLM tools + optional semantic doc enrichment.
6. **Phase 6 — Polish**
   - Hover wire previews, search/filter bar, off-screen wire jump indicators, keyboard shortcuts, and debounced working-tree diff auto-refresh.
