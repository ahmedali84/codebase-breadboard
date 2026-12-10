import {
  BREADBOARD_API_PATH,
  type BreadboardGraphUiState,
  type DeleteCommunitySchemeResponse,
  type EnvironmentDiagnostics,
  type GraphKind,
  type GraphUiStateResponse,
  type WorkspaceCommunitySchemesResponse,
  type WorkspaceGitLogResponse,
  type WorkspaceGitRecencyResponse,
  type WorkspaceGraphResponse,
} from '../shared/types.js';

interface ApiResponse<T> {
  readonly ok: boolean;
  readonly value?: T;
  readonly error?: {
    readonly code: string;
    readonly message: string;
  };
}

function resolveApiUrl(): string {
  const rel = BREADBOARD_API_PATH.replace(/^\/+/, '');
  if (typeof document !== 'undefined' && document.baseURI) {
    return new URL(rel, document.baseURI).toString();
  }
  return BREADBOARD_API_PATH;
}

export interface GraphViewOptions {
  readonly graphKind?: GraphKind;
  readonly diffBase?: string;
  readonly diffTarget?: string | null;
}

export class BreadboardRpcClient {
  private async invoke<T>(endpoint: string, payload: unknown, signal?: AbortSignal): Promise<T> {
    const res = await fetch(resolveApiUrl(), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint, payload }),
      signal,
    });

    let body: ApiResponse<T> | null = null;
    try {
      body = (await res.json()) as ApiResponse<T>;
    } catch {
      body = null;
    }

    if (!res.ok || !body?.ok) {
      throw new Error(body?.error?.message || `Request failed for ${BREADBOARD_API_PATH} (${endpoint}): HTTP ${res.status}`);
    }

    return body.value as T;
  }

  getWorkspaceState(
    workspacePath: string,
    options: { autoIndex?: boolean; wait?: boolean } & GraphViewOptions = {},
    signal?: AbortSignal,
  ): Promise<WorkspaceGraphResponse> {
    return this.invoke<WorkspaceGraphResponse>(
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
  }

  refreshWorkspace(
    workspacePath: string,
    options: { wait?: boolean } & GraphViewOptions = {},
    signal?: AbortSignal,
  ): Promise<WorkspaceGraphResponse> {
    return this.invoke<WorkspaceGraphResponse>(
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
  }

  checkEnvironment(force = false, signal?: AbortSignal): Promise<EnvironmentDiagnostics> {
    return this.invoke<EnvironmentDiagnostics>('checkEnvironment', { force }, signal);
  }

  getGitLog(
    workspacePath: string,
    options: { limit?: number } = {},
    signal?: AbortSignal,
  ): Promise<WorkspaceGitLogResponse> {
    return this.invoke<WorkspaceGitLogResponse>(
      'getGitLog',
      { workspacePath, limit: options.limit },
      signal,
    );
  }

  getGitRecency(
    workspacePath: string,
    options: { limit?: number } = {},
    signal?: AbortSignal,
  ): Promise<WorkspaceGitRecencyResponse> {
    return this.invoke<WorkspaceGitRecencyResponse>(
      'getGitRecency',
      { workspacePath, limit: options.limit },
      signal,
    );
  }

  getUiState(
    workspacePath: string,
    graphId: string,
    signal?: AbortSignal,
  ): Promise<GraphUiStateResponse> {
    return this.invoke<GraphUiStateResponse>('getUiState', { workspacePath, graphId }, signal);
  }

  saveUiState(
    workspacePath: string,
    graphId: string,
    state: BreadboardGraphUiState,
    signal?: AbortSignal,
  ): Promise<GraphUiStateResponse> {
    return this.invoke<GraphUiStateResponse>(
      'saveUiState',
      { workspacePath, graphId, state },
      signal,
    );
  }

  getCommunitySchemes(
    workspacePath: string,
    options: { sinceRevision?: number } = {},
    signal?: AbortSignal,
  ): Promise<WorkspaceCommunitySchemesResponse> {
    return this.invoke<WorkspaceCommunitySchemesResponse>(
      'getCommunitySchemes',
      { workspacePath, sinceRevision: options.sinceRevision },
      signal,
    );
  }

  deleteCommunityScheme(
    workspacePath: string,
    schemeId: string,
    signal?: AbortSignal,
  ): Promise<DeleteCommunitySchemeResponse> {
    return this.invoke<DeleteCommunitySchemeResponse>(
      'deleteCommunityScheme',
      { workspacePath, schemeId },
      signal,
    );
  }
}
