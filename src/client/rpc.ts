import {
  BREADBOARD_API_PATH,
  type BreadboardGraphUiState,
  type EnvironmentDiagnostics,
  type GraphUiStateResponse,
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
    options: { autoIndex?: boolean; wait?: boolean } = {},
    signal?: AbortSignal,
  ): Promise<WorkspaceGraphResponse> {
    return this.invoke<WorkspaceGraphResponse>(
      'getWorkspaceState',
      { workspacePath, autoIndex: options.autoIndex ?? true, wait: options.wait ?? false },
      signal,
    );
  }

  refreshWorkspace(
    workspacePath: string,
    options: { wait?: boolean } = {},
    signal?: AbortSignal,
  ): Promise<WorkspaceGraphResponse> {
    return this.invoke<WorkspaceGraphResponse>(
      'refresh',
      { workspacePath, wait: options.wait ?? false },
      signal,
    );
  }

  checkEnvironment(force = false, signal?: AbortSignal): Promise<EnvironmentDiagnostics> {
    return this.invoke<EnvironmentDiagnostics>('checkEnvironment', { force }, signal);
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

  openInSystemEditor(
    workspacePath: string,
    filePath: string,
    signal?: AbortSignal,
  ): Promise<{ readonly opened: true; readonly path: string }> {
    return this.invoke<{ readonly opened: true; readonly path: string }>(
      'openInSystemEditor',
      { workspacePath, filePath },
      signal,
    );
  }
}
