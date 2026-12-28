import type {
  CustomCommunityScheme,
  GitCommitSummary,
  GitDiffEntry,
  GitDiffHunk,
  ProjectedGraph,
  WorkspaceGitRecencyResponse,
} from '@breadboard/core/shared';

export interface DemoDiffPayload {
  readonly entries: readonly GitDiffEntry[];
  /** Modified code file path -> zero-context hunks for symbol-level attribution. */
  readonly hunks: Readonly<Record<string, readonly GitDiffHunk[]>>;
}

export interface DemoCustomSchemeSeed {
  /** Initial scheme loaded into the demo (may be intentionally stale). */
  readonly initial: CustomCommunityScheme;
  /** Up-to-date scheme applied when the user clicks 1-click Refresh. */
  readonly refreshed?: CustomCommunityScheme;
}

export interface DemoSnapshot {
  readonly version: 1;
  readonly repoName: string;
  readonly repoUrl: string;
  readonly workspacePath: string;
  readonly headCommit: string;
  readonly generatedAt: string;
  readonly graph: ProjectedGraph;
  readonly commits: readonly GitCommitSummary[];
  readonly gitRecency: WorkspaceGitRecencyResponse;
  /** Simulated realistic multi-file agent edit (`HEAD → working tree`). */
  readonly workingTreeDiff: DemoDiffPayload;
  /** Precomputed real commit-range diffs keyed by `"<baseSha>..<targetSha>"`. */
  readonly diffPairs: Readonly<Record<string, DemoDiffPayload>>;
  /** Pre-authored custom community schemes. */
  readonly customSchemes: readonly DemoCustomSchemeSeed[];
}

export interface DemoPreviewWorkingTree {
  /**
   * Simulated working-tree text overrides relative to HEAD:
   * - `string`: modified working-tree contents
   * - `null`: deleted from working tree (pre-deletion base text lives in `deletedBaseFiles`)
   */
  readonly files: Readonly<Record<string, string | null>>;
  /** Files treated as newly added in the simulated working tree (absent at HEAD). */
  readonly addedPaths: readonly string[];
  /** Pre-deletion base contents for simulated deleted paths. */
  readonly deletedBaseFiles: Readonly<Record<string, string>>;
}

/**
 * Lazy-loaded static preview payload (`preview-data.json`) backing the in-UI
 * Code & Diff Preview side panel in the static GitHub Pages demo.
 */
export interface DemoPreviewData {
  readonly version: 1;
  readonly headCommit: string;
  /** Deduplicated UTF-8 source blobs keyed by Git blob SHA (or content id). */
  readonly blobs: Readonly<Record<string, string>>;
  /** `filePath -> blobSha` at `headCommit` for previewable text files. */
  readonly headFiles: Readonly<Record<string, string>>;
  /**
   * Per-commit sparse overrides (`commitSha -> { filePath -> blobSha | null }`)
   * for files that changed across the demo's commit window.
   */
  readonly commitFiles: Readonly<Record<string, Readonly<Record<string, string | null>>>>;
  /** Simulated working-tree edits aligned line-for-line with `snapshot.workingTreeDiff`. */
  readonly workingTree: DemoPreviewWorkingTree;
}
