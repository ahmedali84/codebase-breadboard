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
  return {
    railOrder: value?.railOrder ?? [],
    pinOrder: value?.pinOrder ?? {},
    nodeStates: value?.nodeStates ?? {},
    symbolStates: value?.symbolStates ?? {},
    railColumns: value?.railColumns ?? {},
    hiddenRails: value?.hiddenRails ?? [],
    foldedSections: value?.foldedSections ?? {},
  };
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

export const BREADBOARD_API_PATH = '/api/breadboard';
export const BREADBOARD_TAB_KIND = 'breadboard';
/**
 * The plugin identity, used verbatim as the package name, the Cordis plugin
 * name, the bundle-patch row id, and the client module-loader id. DSH's
 * client-modules scanner resolves `<row-name>/package.json` for the browser
 * half, so these must never diverge.
 */
export const BREADBOARD_PACKAGE_NAME = 'dsh-breadboard-graph';
