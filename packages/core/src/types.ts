export type WorkspaceIndexStatus =
  | 'idle'
  | 'indexing'
  | 'ready'
  | 'empty'
  | 'error'
  | 'missing_cbm';

export type GraphKind = 'map' | 'diff';

/** Git status of one file inside a Diff graph. */
export type BreadboardDiffStatus = 'added' | 'modified' | 'deleted' | 'unchanged';

/** Changed-file statuses a Git comparison can report. */
export type GitDiffStatus = Exclude<BreadboardDiffStatus, 'unchanged'>;

export interface GitDiffEntry {
  readonly path: string;
  readonly status: GitDiffStatus;
}

/** One `--unified=0` diff hunk in 1-based line coordinates. */
export interface GitDiffHunk {
  readonly oldStart: number;
  readonly oldCount: number;
  readonly newStart: number;
  readonly newCount: number;
  /** Removed (`-`) line bodies from this hunk, without the leading `-`. */
  readonly removedLines?: readonly string[];
}

/** Whether a Diff graph compares a revision against the working tree or another revision. */
export type BreadboardDiffMode = 'worktree' | 'range';

export interface BreadboardDiffCounts {
  readonly added: number;
  readonly modified: number;
  readonly deleted: number;
  readonly unchanged: number;
}

export interface BreadboardDiffInfo {
  readonly status: 'ready' | 'unavailable' | 'error';
  readonly mode: BreadboardDiffMode;
  /** User-supplied base revision; `HEAD` by default. */
  readonly base: string;
  /** User-supplied target revision; null means the working tree. */
  readonly target: string | null;
  /** Compact label such as `HEAD → working tree` or `main..feature`. */
  readonly rangeLabel: string;
  readonly baseCommit: string | null;
  readonly targetCommit: string | null;
  readonly counts: BreadboardDiffCounts;
  /** True when the change list exceeded the per-diff cap. */
  readonly truncated: boolean;
  readonly error: string | null;
}

/** One commit entry from the workspace's first-parent Git history. */
export interface GitCommitSummary {
  readonly sha: string;
  readonly shortSha: string;
  readonly subject: string;
  readonly isHead: boolean;
}

/** RPC payload for recent first-parent Git commits in a workspace. */
export interface WorkspaceGitLogResponse {
  readonly workspacePath: string;
  readonly isGitRepo: boolean;
  readonly headCommit: string | null;
  readonly commits: readonly GitCommitSummary[];
  readonly truncated: boolean;
  readonly error: string | null;
}

/** RPC payload for per-file Git modification timestamps and dirty worktree paths. */
export interface WorkspaceGitRecencyResponse {
  readonly workspacePath: string;
  readonly isGitRepo: boolean;
  readonly headCommit: string | null;
  /** Unix epoch seconds at which Git recency was sampled. */
  readonly fetchedAt: number;
  /** Workspace-relative POSIX path -> latest commit timestamp (Unix seconds). */
  readonly lastModifiedByPath: Readonly<Record<string, number>>;
  /** Workspace-relative POSIX paths modified, staged, or untracked in the working tree. */
  readonly dirtyPaths: readonly string[];
  readonly truncated: boolean;
  readonly error: string | null;
}

/** Built-in community lens ids (custom AI schemes extend this union with `custom:<id>`). */
export type BuiltinCommunityLensId = 'coupling' | 'role' | 'recency' | 'off';

/** Active community lens id (built-in or saved custom scheme). */
export type CommunityLensId = BuiltinCommunityLensId | (string & {});

/** Palette semantics for a community lens. */
export type CommunityLensScale = 'categorical' | 'heatmap' | 'monochrome';

/** Summary entry describing one selectable community lens. */
export interface CommunityLensDescriptor {
  readonly id: CommunityLensId;
  readonly label: string;
  readonly kind: 'builtin' | 'custom';
  readonly scale: CommunityLensScale;
  readonly description: string;
  readonly available: boolean;
  readonly unavailableReason?: string;
}

/** Persisted per-graph community lens configuration (sparse in `ui-state.json`). */
export interface BreadboardLensPreference {
  readonly lensId: CommunityLensId;
  /** Leiden modularity resolution for `coupling` (0.4–2.5, default 1.0). */
  readonly couplingResolution: number;
  /** Adaptive timeframe band count for `recency` (2–6, default 4). */
  readonly recencyBands: number;
}

export const DEFAULT_COUPLING_RESOLUTION = 1.0;
export const MIN_COUPLING_RESOLUTION = 0.4;
export const MAX_COUPLING_RESOLUTION = 2.5;
export const DEFAULT_RECENCY_BANDS = 4;
export const MIN_RECENCY_BANDS = 2;
export const MAX_RECENCY_BANDS = 6;

export const CUSTOM_LENS_PREFIX = 'custom:';
export const CUSTOM_SCHEME_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

const BUILTIN_LENS_IDS: ReadonlySet<string> = new Set(['coupling', 'role', 'recency', 'off']);
const CUSTOM_LENS_ID_RE = /^custom:[A-Za-z0-9._-]{1,64}$/;

export function customLensId(schemeId: string): CommunityLensId {
  return `${CUSTOM_LENS_PREFIX}${schemeId}`;
}

export function parseCustomLensId(lensId: string): string | null {
  if (!lensId.startsWith(CUSTOM_LENS_PREFIX)) return null;
  const schemeId = lensId.slice(CUSTOM_LENS_PREFIX.length);
  return CUSTOM_SCHEME_ID_RE.test(schemeId) ? schemeId : null;
}

export function isValidCommunityLensId(value: unknown): value is CommunityLensId {
  if (typeof value !== 'string') return false;
  return BUILTIN_LENS_IDS.has(value) || CUSTOM_LENS_ID_RE.test(value);
}

/** One community bucket inside a user- or AI-created custom community scheme. */
export interface CustomCommunityDefinition {
  /** Stable slug key referenced by `assignments` and `fallbackCommunity`. */
  readonly key: string;
  /** Human-readable display label shown in the Legend and Active Node Bar. */
  readonly label: string;
  /** Hex color (`#RRGGBB`) for pins and symbols in this community. */
  readonly color: string;
  /** Optional short explanation shown on hover in the Legend. */
  readonly description?: string;
}

/**
 * One persisted custom community scheme stored in workspace plugin data
 * (`communities.json`). Snapshot metadata (`sourceCommit`, `sourceIndexedAt`,
 * `sourceFiles`) enables honest staleness detection and one-click Refresh back
 * to the session AI agent with the original `prompt`.
 */
export interface CustomCommunityScheme {
  readonly id: string;
  readonly name: string;
  /** Original user prompt / sorting instructions reused by 1-click Refresh. */
  readonly prompt: string;
  readonly description?: string;
  readonly communities: readonly CustomCommunityDefinition[];
  /** Workspace-relative POSIX file path -> community `key`. */
  readonly assignments: Readonly<Record<string, string>>;
  /** Optional default community `key` for files not listed in `assignments`. */
  readonly fallbackCommunity?: string | null;
  /** Git HEAD SHA when this scheme was last saved, if available. */
  readonly sourceCommit: string | null;
  /** `ProjectedGraph.builtAt` timestamp when this scheme was last saved. */
  readonly sourceIndexedAt: string | null;
  /** Sorted workspace-relative code file paths indexed when this scheme was saved. */
  readonly sourceFiles: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Computed drift between a saved custom scheme and the current workspace graph. */
export interface CustomSchemeStaleness {
  readonly isStale: boolean;
  readonly newFiles: readonly string[];
  readonly removedFiles: readonly string[];
  readonly unassignedFiles: readonly string[];
  readonly commitChanged: boolean;
  readonly indexChanged: boolean;
  /** Compact human summary such as `"2 new files"` or `"new commits"`, or null when fresh. */
  readonly reason: string | null;
}

/** RPC payload for listing and live-syncing saved custom community schemes. */
export interface WorkspaceCommunitySchemesResponse {
  readonly workspacePath: string;
  readonly changed: boolean;
  readonly revision: number;
  readonly activationRevision: number;
  readonly activatedLensId: CommunityLensId | null;
  /** Present when `changed` is true (omitted on unchanged fast-path polls). */
  readonly schemes?: readonly CustomCommunityScheme[];
}

/** RPC payload returned after deleting a saved custom community scheme. */
export interface DeleteCommunitySchemeResponse {
  readonly workspacePath: string;
  readonly deleted: boolean;
  readonly revision: number;
  readonly activationRevision: number;
  readonly activatedLensId: CommunityLensId | null;
  readonly schemes: readonly CustomCommunityScheme[];
}

export function clampCouplingResolution(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_COUPLING_RESOLUTION;
  const clamped = Math.min(MAX_COUPLING_RESOLUTION, Math.max(MIN_COUPLING_RESOLUTION, value));
  return Math.round(clamped * 10) / 10;
}

export function clampRecencyBands(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_RECENCY_BANDS;
  return Math.min(MAX_RECENCY_BANDS, Math.max(MIN_RECENCY_BANDS, Math.round(value)));
}

export function defaultLensPreference(): BreadboardLensPreference {
  return {
    lensId: 'coupling',
    couplingResolution: DEFAULT_COUPLING_RESOLUTION,
    recencyBands: DEFAULT_RECENCY_BANDS,
  };
}

export function normalizeLensPreference(
  value: Partial<BreadboardLensPreference> | null | undefined,
): BreadboardLensPreference {
  const lensId = isValidCommunityLensId(value?.lensId) ? value.lensId : 'coupling';
  return {
    lensId,
    couplingResolution: clampCouplingResolution(value?.couplingResolution),
    recencyBands: clampRecencyBands(value?.recencyBands),
  };
}

export function isDefaultLensPreference(pref: BreadboardLensPreference): boolean {
  return (
    pref.lensId === 'coupling' &&
    pref.couplingResolution === DEFAULT_COUPLING_RESOLUTION &&
    pref.recencyBands === DEFAULT_RECENCY_BANDS
  );
}

export function emptyDiffCounts(): BreadboardDiffCounts {
  return { added: 0, modified: 0, deleted: 0, unchanged: 0 };
}

export interface EnvironmentDiagnostics {
  readonly cbmPath: string | null;
  readonly cbmAvailable: boolean;
  readonly cbmVersion: string | null;
  readonly gitAvailable: boolean;
  readonly error?: string;
}

/** Per-pin presentation state: collapsed, or expanded inline. */
export type BreadboardNodeState = 'collapsed' | 'expanded';

/**
 * Persisted per-graph canvas state.
 *
 * Ordering overrides are intentionally sparse: ids not listed keep the
 * deterministic projection order, so files added by a later index appear in
 * their natural position instead of being pushed to the end.
 */
export interface BreadboardGraphUiState {
  /** Rail ids in user order; unknown ids are ignored. */
  readonly railOrder: readonly string[];
  /** Rail id -> pin ids (file paths) in user order, applied within sections. */
  readonly pinOrder: Readonly<Record<string, readonly string[]>>;
  /** Pin id -> expanded state. Collapsed pins have no entry. */
  readonly nodeStates: Readonly<Record<string, BreadboardNodeState>>;
  /** Owner symbol id -> expanded state. Collapsed symbols have no entry. */
  readonly symbolStates: Readonly<Record<string, BreadboardNodeState>>;
  /** Rail id -> file-column count (2 or 3); a missing entry means one column. */
  readonly railColumns: Readonly<Record<string, number>>;
  /** Rail ids collapsed into a compact `+` run. */
  readonly hiddenRails: readonly string[];
  /** Rail id -> folded section ids (subfolders collapsed to their header). */
  readonly foldedSections: Readonly<Record<string, readonly string[]>>;
  /** Optional persisted community lens preference; omitted when default (`coupling`, 1.0, 4). */
  readonly lens?: BreadboardLensPreference;
}

/** Current on-disk schema version for `ui-state.json`. */
export const BREADBOARD_UI_STATE_VERSION = 3;

/** RPC payload for one graph's persisted canvas state. */
export interface GraphUiStateResponse {
  readonly graphId: string;
  readonly state: BreadboardGraphUiState;
}

/** A fresh state object; never share one mutable default between callers. */
export function emptyGraphUiState(): BreadboardGraphUiState {
  return {
    railOrder: [],
    pinOrder: {},
    nodeStates: {},
    symbolStates: {},
    railColumns: {},
    hiddenRails: [],
    foldedSections: {},
  };
}

/**
 * Fill fields missing from an older host's response. The current host
 * sanitizes before replying, but a reloaded client can meet a host that has not
 * been restarted yet.
 */
export function normalizeGraphUiState(
  value: Partial<BreadboardGraphUiState> | null | undefined,
): BreadboardGraphUiState {
  const base: BreadboardGraphUiState = {
    railOrder: value?.railOrder ?? [],
    pinOrder: value?.pinOrder ?? {},
    nodeStates: value?.nodeStates ?? {},
    symbolStates: value?.symbolStates ?? {},
    railColumns: value?.railColumns ?? {},
    hiddenRails: value?.hiddenRails ?? [],
    foldedSections: value?.foldedSections ?? {},
  };
  if (value?.lens) {
    const normalizedLens = normalizeLensPreference(value.lens);
    if (!isDefaultLensPreference(normalizedLens)) {
      return { ...base, lens: normalizedLens };
    }
  }
  return base;
}

export interface BreadboardSymbol {
  readonly id: string;
  readonly label: string;
  readonly kind: string;
  readonly sourceLocation: string | null;
  /** 1-based inclusive start line from CBM, when available. */
  readonly startLine?: number;
  /** 1-based inclusive end line from CBM, when available. */
  readonly endLine?: number;
  readonly community: number | null;
  readonly inDegree: number;
  readonly outDegree: number;
  /** Total degree normalized within this symbol's hierarchy tier in the file. */
  readonly normalizedSize: number;
  /** Number of direct member symbols owned by this declaration (omitted for leaves). */
  readonly memberCount?: number;
  /** Owning symbol id when this symbol is a member of another declaration in the same file. */
  readonly parentId?: string;
  /** Display label of the owning symbol (e.g. `AddRule` or `Outer.Inner`). */
  readonly parentLabel?: string;
  /** Set only by a Diff graph overlay; Map symbols leave this undefined. */
  readonly diffStatus?: BreadboardDiffStatus;
}

/** Qualified display name for a symbol (`Owner.member` for members, bare `label` otherwise). */
export function symbolDisplayName(symbol: Pick<BreadboardSymbol, 'label' | 'parentLabel'>): string {
  return symbol.parentLabel ? `${symbol.parentLabel}.${symbol.label}` : symbol.label;
}

export interface BreadboardPin {
  readonly id: string;
  readonly filePath: string;
  readonly fileName: string;
  readonly railId: string;
  readonly sectionId: string;
  readonly community: number | null;
  readonly communityColor: string;
  readonly symbolCount: number;
  readonly symbols: readonly BreadboardSymbol[];
  readonly inDegree: number;
  readonly outDegree: number;
  readonly totalDegree: number;
  readonly normalizedSize: number;
  readonly isOrphan: boolean;
  /** Set only by a Diff graph overlay; Map pins leave this undefined. */
  readonly diffStatus?: BreadboardDiffStatus;
}

export interface BreadboardSection {
  readonly id: string;
  readonly label: string;
  readonly pins: readonly BreadboardPin[];
}

export interface BreadboardRail {
  readonly id: string;
  readonly label: string;
  readonly sections: readonly BreadboardSection[];
  readonly fileCount: number;
  readonly symbolCount: number;
  readonly orphanCount: number;
}

export interface BreadboardEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly weight: number;
  readonly relations: Readonly<Record<string, number>>;
}

export type BreadboardConfidence = 'EXTRACTED' | 'INFERRED' | 'UNKNOWN';

/** One declaration-to-declaration dependency edge. */
export interface BreadboardSymbolEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly relation: string;
  readonly confidence: BreadboardConfidence;
  readonly weight: number;
}

export interface BreadboardCommunity {
  readonly id: number;
  readonly label: string;
  readonly color: string;
  readonly fileCount: number;
  readonly symbolCount: number;
  /** Optional short explanation shown on hover in the Legend. */
  readonly description?: string;
}

export interface BreadboardStats {
  readonly totalNodes: number;
  readonly fileCount: number;
  readonly symbolCount: number;
  readonly edgeCount: number;
  readonly symbolEdgeCount: number;
  readonly orphanCount: number;
  readonly communityCount: number;
  readonly railCount: number;
}

export interface ProjectedGraph {
  readonly directed: boolean;
  readonly builtAt: string;
  readonly builtAtCommit: string | null;
  readonly rails: readonly BreadboardRail[];
  readonly edges: readonly BreadboardEdge[];
  readonly symbolEdges: readonly BreadboardSymbolEdge[];
  readonly communities: readonly BreadboardCommunity[];
  readonly stats: BreadboardStats;
}

export interface WorkspaceGraphResponse {
  readonly workspacePath: string;
  readonly graphId: string;
  readonly graphName: string;
  readonly graphKind: GraphKind;
  readonly status: WorkspaceIndexStatus;
  readonly progress: string | null;
  readonly error: string | null;
  readonly isGitRepo: boolean;
  readonly headCommit: string | null;
  readonly indexedCommit: string | null;
  readonly stale: boolean;
  readonly lastIndexedAt: string | null;
  readonly durationMs: number | null;
  readonly environment: EnvironmentDiagnostics;
  readonly graph: ProjectedGraph | null;
  /** Present only for Diff graphs; null for Map graphs. */
  readonly diff: BreadboardDiffInfo | null;
}
