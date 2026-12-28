import type {
  BreadboardGraphUiState,
  DeleteCommunitySchemeResponse,
  EnvironmentDiagnostics,
  GraphUiStateResponse,
  WorkspaceCommunitySchemesResponse,
  WorkspaceGitLogResponse,
  WorkspaceGitRecencyResponse,
  WorkspaceGraphResponse,
} from '@breadboard/core/shared';
import type { BreadboardRpc, GraphViewOptions } from '@breadboard/ui';
import type {
  FileDiffPreviewResponse,
  FilePreviewResponse,
  FsCompletionResponse,
  StandaloneServerInfo,
  StandaloneSettings,
  WorkspaceSummary,
} from '../shared-types.js';

async function requestJson<T>(
  url: string,
  init: RequestInit = {},
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  if (!res.ok) {
    const errMsg =
      parsed && typeof parsed === 'object' && 'error' in parsed && typeof (parsed as { error?: unknown }).error === 'string'
        ? (parsed as { error: string }).error
        : `HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return parsed as T;
}

export interface StandaloneClient {
  readonly rpc: BreadboardRpc;
  /** Mark the next `rpc.refreshWorkspace` call as a soft watcher refresh (fast git diff + drift-only CBM). */
  markNextRefreshSoft(): void;
  getInfo(): Promise<StandaloneServerInfo>;
  openWorkspace(workspacePath: string): Promise<{
    readonly activeWorkspace: string | null;
    readonly workspaces: readonly WorkspaceSummary[];
  }>;
  pinWorkspace(workspacePath: string, pinned: boolean): Promise<{
    readonly activeWorkspace: string | null;
    readonly workspaces: readonly WorkspaceSummary[];
  }>;
  removeWorkspace(workspacePath: string): Promise<{
    readonly activeWorkspace: string | null;
    readonly workspaces: readonly WorkspaceSummary[];
  }>;
  completeDirectories(prefix: string, signal?: AbortSignal): Promise<FsCompletionResponse>;
  getFilePreview(
    workspacePath: string,
    filePath: string,
    signal?: AbortSignal,
  ): Promise<FilePreviewResponse>;
  getFileDiffPreview(
    workspacePath: string,
    filePath: string,
    base: string,
    target: string | null,
    signal?: AbortSignal,
  ): Promise<FileDiffPreviewResponse>;
  updateSettings(patch: Partial<StandaloneSettings>): Promise<{
    readonly settings: StandaloneSettings;
  }>;
}

export function createStandaloneClient(baseUrl = ''): StandaloneClient {
  let nextRefreshSoft = false;

  const callRpc = <T>(
    endpoint: string,
    payload: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> =>
    requestJson<T>(`${baseUrl}/api/rpc`, {
      method: 'POST',
      body: JSON.stringify({ endpoint, payload }),
      signal,
    });

  const rpc: BreadboardRpc = {
    getWorkspaceState(workspacePath, options: { autoIndex?: boolean; wait?: boolean } & GraphViewOptions = {}, signal) {
      return callRpc<WorkspaceGraphResponse>(
        'getWorkspaceState',
        {
          workspacePath,
          autoIndex: options.autoIndex ?? true,
          wait: options.wait ?? false,
          graphKind: options.graphKind ?? 'map',
          diffBase: options.diffBase,
          diffTarget: options.diffTarget ?? null,
        },
        signal,
      );
    },

    refreshWorkspace(workspacePath, options: { wait?: boolean } & GraphViewOptions = {}, signal) {
      if (nextRefreshSoft) {
        nextRefreshSoft = false;
        return callRpc<WorkspaceGraphResponse>(
          'getWorkspaceState',
          {
            workspacePath,
            autoIndex: true,
            wait: options.wait ?? false,
            graphKind: options.graphKind ?? 'map',
            diffBase: options.diffBase,
            diffTarget: options.diffTarget ?? null,
          },
          signal,
        );
      }
      return callRpc<WorkspaceGraphResponse>(
        'refresh',
        {
          workspacePath,
          wait: options.wait ?? false,
          graphKind: options.graphKind ?? 'map',
          diffBase: options.diffBase,
          diffTarget: options.diffTarget ?? null,
        },
        signal,
      );
    },

    checkEnvironment(force = false, signal) {
      return callRpc<EnvironmentDiagnostics>('checkEnvironment', { force }, signal);
    },

    getGitLog(workspacePath, options = {}, signal) {
      return callRpc<WorkspaceGitLogResponse>(
        'getGitLog',
        options.limit !== undefined ? { workspacePath, limit: options.limit } : { workspacePath },
        signal,
      );
    },

    getGitRecency(workspacePath, options = {}, signal) {
      return callRpc<WorkspaceGitRecencyResponse>(
        'getGitRecency',
        options.limit !== undefined ? { workspacePath, limit: options.limit } : { workspacePath },
        signal,
      );
    },

    getUiState(workspacePath, graphId, signal) {
      return callRpc<GraphUiStateResponse>('getUiState', { workspacePath, graphId }, signal);
    },

    saveUiState(workspacePath, graphId, state: BreadboardGraphUiState, signal) {
      return callRpc<GraphUiStateResponse>('saveUiState', { workspacePath, graphId, state }, signal);
    },

    getCommunitySchemes(workspacePath, options = {}, signal) {
      return callRpc<WorkspaceCommunitySchemesResponse>(
        'getCommunitySchemes',
        options.sinceRevision !== undefined
          ? { workspacePath, sinceRevision: options.sinceRevision }
          : { workspacePath },
        signal,
      );
    },

    deleteCommunityScheme(workspacePath, schemeId, signal) {
      return callRpc<DeleteCommunitySchemeResponse>(
        'deleteCommunityScheme',
        { workspacePath, schemeId },
        signal,
      );
    },
  };

  return {
    rpc,
    markNextRefreshSoft() {
      nextRefreshSoft = true;
    },
    getInfo() {
      return requestJson<StandaloneServerInfo>(`${baseUrl}/api/info`);
    },
    openWorkspace(workspacePath) {
      return requestJson(`${baseUrl}/api/workspaces/open`, {
        method: 'POST',
        body: JSON.stringify({ workspacePath }),
      });
    },
    pinWorkspace(workspacePath, pinned) {
      return requestJson(`${baseUrl}/api/workspaces/pin`, {
        method: 'POST',
        body: JSON.stringify({ workspacePath, pinned }),
      });
    },
    removeWorkspace(workspacePath) {
      return requestJson(`${baseUrl}/api/workspaces/remove`, {
        method: 'POST',
        body: JSON.stringify({ workspacePath }),
      });
    },
    completeDirectories(prefix, signal) {
      return requestJson<FsCompletionResponse>(
        `${baseUrl}/api/fs/complete?prefix=${encodeURIComponent(prefix)}`,
        { signal },
      );
    },
    getFilePreview(workspacePath, filePath, signal) {
      const qs = new URLSearchParams({ workspacePath, filePath });
      return requestJson<FilePreviewResponse>(`${baseUrl}/api/file?${qs.toString()}`, { signal });
    },
    getFileDiffPreview(workspacePath, filePath, base, target, signal) {
      const qs = new URLSearchParams({ workspacePath, filePath, base });
      if (target) qs.set('target', target);
      return requestJson<FileDiffPreviewResponse>(`${baseUrl}/api/diff-file?${qs.toString()}`, {
        signal,
      });
    },
    updateSettings(patch) {
      return requestJson(`${baseUrl}/api/settings`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
    },
  };
}
