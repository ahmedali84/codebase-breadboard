import type {
  BreadboardDiffStatus,
  BreadboardGraphUiState,
  DeleteCommunitySchemeResponse,
  EnvironmentDiagnostics,
  GraphKind,
  GraphUiStateResponse,
  WorkspaceCommunitySchemesResponse,
  WorkspaceGitLogResponse,
  WorkspaceGitRecencyResponse,
  WorkspaceGraphResponse,
} from '@breadboard/core/shared';

export interface GraphViewOptions {
  readonly graphKind?: GraphKind;
  readonly diffBase?: string;
  readonly diffTarget?: string | null;
}

/** Harness-agnostic RPC surface required by `<BreadboardApp />`. */
export interface BreadboardRpc {
  getWorkspaceState(
    workspacePath: string,
    options?: { autoIndex?: boolean; wait?: boolean } & GraphViewOptions,
    signal?: AbortSignal,
  ): Promise<WorkspaceGraphResponse>;

  refreshWorkspace(
    workspacePath: string,
    options?: { wait?: boolean } & GraphViewOptions,
    signal?: AbortSignal,
  ): Promise<WorkspaceGraphResponse>;

  checkEnvironment(force?: boolean, signal?: AbortSignal): Promise<EnvironmentDiagnostics>;

  getGitLog(
    workspacePath: string,
    options?: { limit?: number },
    signal?: AbortSignal,
  ): Promise<WorkspaceGitLogResponse>;

  getGitRecency(
    workspacePath: string,
    options?: { limit?: number },
    signal?: AbortSignal,
  ): Promise<WorkspaceGitRecencyResponse>;

  getUiState(
    workspacePath: string,
    graphId: string,
    signal?: AbortSignal,
  ): Promise<GraphUiStateResponse>;

  saveUiState(
    workspacePath: string,
    graphId: string,
    state: BreadboardGraphUiState,
    signal?: AbortSignal,
  ): Promise<GraphUiStateResponse>;

  getCommunitySchemes(
    workspacePath: string,
    options?: { sinceRevision?: number },
    signal?: AbortSignal,
  ): Promise<WorkspaceCommunitySchemesResponse>;

  deleteCommunityScheme(
    workspacePath: string,
    schemeId: string,
    signal?: AbortSignal,
  ): Promise<DeleteCommunitySchemeResponse>;
}

export interface BreadboardPromptResult {
  readonly sent: boolean;
  readonly error?: string;
}

export interface BreadboardOpenFileDiffContext {
  readonly base: string;
  /** `null` compares against the working tree. */
  readonly target: string | null;
  readonly status?: BreadboardDiffStatus;
  readonly rangeLabel?: string;
}

export interface BreadboardOpenFileOptions {
  readonly line?: number;
  /** Present only when opened from Diff mode on a host with `supportsDiffPreview: true`. */
  readonly diff?: BreadboardOpenFileDiffContext;
}

export interface BreadboardOpenFileResult {
  readonly opened: boolean;
  readonly error?: string;
}

/**
 * Host contract injected into `<BreadboardApp />` by each desktop harness
 * adapter (DSH native React, OpenCode GUI panel, MCP App hosts, etc.).
 */
export interface BreadboardHost {
  readonly rpc: BreadboardRpc;
  /** Active workspace directory, or undefined when none is selected yet. */
  readonly workspacePath: string | undefined;
  /** Whether the panel is currently visible (used for layout sizing & popup dismissal). */
  readonly visible: boolean;
  /** Optional hint that the host's chat session is actively streaming/running. */
  readonly sessionRunning?: boolean;
  /** Optional CSS theme class applied on `.bb-root` (e.g. `bb-theme-dsh` or `bb-theme-mcp`). */
  readonly themeClassName?: string;
  /** Optional extra CSS rules appended to Breadboard's stylesheet. */
  readonly extraStyles?: string;
  /** Open a workspace-relative file in the host's file preview/editor (optional 1-based line). */
  readonly openFile?: (
    filePath: string,
    options?: BreadboardOpenFileOptions,
  ) => Promise<BreadboardOpenFileResult | void> | BreadboardOpenFileResult | void;
  /**
   * Opt-in flag for web hosts that render unified diffs in-UI (Standalone, Demo).
   * When omitted or false (DSH, OpenCode), Preview keeps opening plain files in
   * the harness's native viewer and deleted pins remain non-previewable.
   */
  readonly supportsDiffPreview?: boolean;
  /** Send a prompt directly to the owning chat conversation. */
  readonly sendPrompt?: (text: string) => Promise<BreadboardPromptResult>;
  /** Copy text to clipboard; defaults to browser clipboard + textarea fallback. */
  readonly copyText?: (text: string) => Promise<boolean>;
  /** Bind host-level toolbar commands (such as a panel header refresh action). */
  readonly bindCommands?: (commands: { readonly refresh?: () => void }) => () => void;
  /**
   * Optional workspace choices & callback for hosts that open the side panel
   * without a bound workspace (for example, an MCP App entrypoint invoked with `{}`).
   */
  readonly availableWorkspaces?: readonly string[];
  readonly onSelectWorkspace?: (workspacePath: string) => void;
}

/**
 * Convert Breadboard's `sourceLocation` (`L68`) to a 1-based line number.
 * Unknown or malformed locations return `undefined`.
 */
export function parseSourceLine(sourceLocation: string | null | undefined): number | undefined {
  if (!sourceLocation) return undefined;
  const match = /^L(\d+)(?:\b|$)/.exec(sourceLocation.trim());
  if (!match) return undefined;
  const line = Number(match[1]);
  return Number.isInteger(line) && line >= 1 ? line : undefined;
}
