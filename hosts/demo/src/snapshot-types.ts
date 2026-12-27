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
