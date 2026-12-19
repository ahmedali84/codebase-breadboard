import React from 'react';
import { createRoot } from 'react-dom/client';
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostCapabilities,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import * as z from 'zod/v4';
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
import {
  BreadboardApp,
  type BreadboardHost,
  type BreadboardOpenFileResult,
  type BreadboardPromptResult,
  type BreadboardRpc,
  type GraphViewOptions,
} from '@breadboard/ui';
import {
  BREADBOARD_BRIDGE_METHODS,
  type BreadboardBridgeHostCapabilities,
  type BreadboardBridgeHostContext,
} from './bridge-protocol.js';
import {
  CHUNK_READ_CONCURRENCY,
  isBreadboardChunkEnvelope,
  type BreadboardChunkEnvelope,
} from './chunking.js';
import { OpencodeEmbedTransport } from './embed-transport.js';

const BridgeOpenFileResultSchema = z
  .object({
    opened: z.boolean().optional(),
    error: z.string().optional(),
  })
  .loose();

const BridgeCopyTextResultSchema = z
  .object({
    copied: z.boolean().optional(),
  })
  .loose();

interface ResolvedWorkspacesPayload {
  readonly workspacePath?: string | null;
  readonly availableWorkspaces?: readonly string[];
}

function extractToolText(result: CallToolResult): string {
  const parts: string[] = [];
  for (const item of result.content ?? []) {
    if (item && item.type === 'text' && typeof item.text === 'string') {
      parts.push(item.text);
    }
  }
  return parts.join('\n').trim();
}

function decodeToolPayload<T>(result: CallToolResult, toolName: string): T {
  if (result.isError) {
    throw new Error(extractToolText(result) || `MCP tool "${toolName}" failed.`);
  }
  if (result.structuredContent !== undefined) {
    return result.structuredContent as T;
  }
  const text = extractToolText(result);
  if (text) {
    return JSON.parse(text) as T;
  }
  throw new Error(`MCP tool "${toolName}" returned an empty payload.`);
}

function applyHostContextTheme(ctx: McpUiHostContext | undefined): void {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.setAttribute('data-theme', ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

class McpAppBreadboardRpc implements BreadboardRpc {
  constructor(private readonly app: App) {}

  private async call<T>(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> {
    const result = await this.app.callServerTool(
      { name, arguments: args },
      signal ? { signal } : undefined,
    );
    const decoded = decodeToolPayload<T | BreadboardChunkEnvelope>(result, name);
    if (!isBreadboardChunkEnvelope(decoded)) {
      return decoded;
    }
    return this.assembleChunkedPayload<T>(decoded, name, signal);
  }

  private async assembleChunkedPayload<T>(
    first: BreadboardChunkEnvelope,
    toolName: string,
    signal?: AbortSignal,
  ): Promise<T> {
    if (first.chunkIndex !== 0) {
      throw new Error(
        `MCP tool "${toolName}" returned unexpected initial chunk index ${first.chunkIndex}.`,
      );
    }
    const parts: string[] = new Array<string>(first.totalChunks);
    parts[0] = first.data;

    let nextIndex = 1;
    const workerCount = Math.min(CHUNK_READ_CONCURRENCY, Math.max(0, first.totalChunks - 1));
    const runWorker = async (): Promise<void> => {
      while (nextIndex < first.totalChunks) {
        if (signal?.aborted) {
          throw new Error('Request aborted');
        }
        const chunkIndex = nextIndex;
        nextIndex += 1;
        const chunkRes = await this.app.callServerTool(
          {
            name: 'breadboard_app_read_chunk',
            arguments: { transferId: first.transferId, chunkIndex },
          },
          signal ? { signal } : undefined,
        );
        const envelope = decodeToolPayload<BreadboardChunkEnvelope>(
          chunkRes,
          'breadboard_app_read_chunk',
        );
        if (
          !isBreadboardChunkEnvelope(envelope) ||
          envelope.transferId !== first.transferId ||
          envelope.chunkIndex !== chunkIndex
        ) {
          throw new Error(
            `MCP tool "${toolName}" returned an invalid chunk envelope for index ${chunkIndex}.`,
          );
        }
        parts[chunkIndex] = envelope.data;
      }
    };

    if (workerCount > 0) {
      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    }

    return JSON.parse(parts.join('')) as T;
  }

  resolveWorkspaces(workspacePath?: string, signal?: AbortSignal): Promise<ResolvedWorkspacesPayload> {
    return this.call<ResolvedWorkspacesPayload>(
      'breadboard_app_resolve_workspaces',
      workspacePath ? { workspacePath } : {},
      signal,
    );
  }

  getWorkspaceState(
    workspacePath: string,
    options: { autoIndex?: boolean; wait?: boolean } & GraphViewOptions = {},
    signal?: AbortSignal,
  ): Promise<WorkspaceGraphResponse> {
    return this.call<WorkspaceGraphResponse>(
      'breadboard_app_get_workspace_state',
      {
        workspacePath,
        autoIndex: options.autoIndex ?? true,
        wait: options.wait ?? false,
        graphKind: options.graphKind ?? 'map',
        diffBase: options.diffBase ?? null,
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
    return this.call<WorkspaceGraphResponse>(
      'breadboard_app_refresh_workspace',
      {
        workspacePath,
        wait: options.wait ?? false,
        graphKind: options.graphKind ?? 'map',
        diffBase: options.diffBase ?? null,
        diffTarget: options.diffTarget ?? null,
      },
      signal,
    );
  }

  checkEnvironment(force = false, signal?: AbortSignal): Promise<EnvironmentDiagnostics> {
    return this.call<EnvironmentDiagnostics>('breadboard_app_check_environment', { force }, signal);
  }

  getGitLog(
    workspacePath: string,
    options: { limit?: number } = {},
    signal?: AbortSignal,
  ): Promise<WorkspaceGitLogResponse> {
    return this.call<WorkspaceGitLogResponse>(
      'breadboard_app_get_git_log',
      options.limit !== undefined ? { workspacePath, limit: options.limit } : { workspacePath },
      signal,
    );
  }

  getGitRecency(
    workspacePath: string,
    options: { limit?: number } = {},
    signal?: AbortSignal,
  ): Promise<WorkspaceGitRecencyResponse> {
    return this.call<WorkspaceGitRecencyResponse>(
      'breadboard_app_get_git_recency',
      options.limit !== undefined ? { workspacePath, limit: options.limit } : { workspacePath },
      signal,
    );
  }

  getUiState(
    workspacePath: string,
    graphId: string,
    signal?: AbortSignal,
  ): Promise<GraphUiStateResponse> {
    return this.call<GraphUiStateResponse>(
      'breadboard_app_get_ui_state',
      { workspacePath, graphId },
      signal,
    );
  }

  saveUiState(
    workspacePath: string,
    graphId: string,
    state: BreadboardGraphUiState,
    signal?: AbortSignal,
  ): Promise<GraphUiStateResponse> {
    return this.call<GraphUiStateResponse>(
      'breadboard_app_save_ui_state',
      { workspacePath, graphId, state },
      signal,
    );
  }

  getCommunitySchemes(
    workspacePath: string,
    options: { sinceRevision?: number } = {},
    signal?: AbortSignal,
  ): Promise<WorkspaceCommunitySchemesResponse> {
    return this.call<WorkspaceCommunitySchemesResponse>(
      'breadboard_app_get_community_schemes',
      options.sinceRevision !== undefined
        ? { workspacePath, sinceRevision: options.sinceRevision }
        : { workspacePath },
      signal,
    );
  }

  deleteCommunityScheme(
    workspacePath: string,
    schemeId: string,
    signal?: AbortSignal,
  ): Promise<DeleteCommunitySchemeResponse> {
    return this.call<DeleteCommunitySchemeResponse>(
      'breadboard_app_delete_community_scheme',
      { workspacePath, schemeId },
      signal,
    );
  }
}

function BreadboardMcpAppRoot() {
  const appRef = React.useRef<App | null>(null);
  if (!appRef.current) {
    appRef.current = new App({ name: 'Breadboard', version: '0.1.0' }, {});
  }
  const app = appRef.current;

  const rpc = React.useMemo(() => new McpAppBreadboardRpc(app), [app]);
  const [connected, setConnected] = React.useState(false);
  const [connectError, setConnectError] = React.useState<string | null>(null);
  const [capabilities, setCapabilities] = React.useState<McpUiHostCapabilities | undefined>();
  const [hostVisible, setHostVisible] = React.useState(true);
  const [bridgeHostCaps, setBridgeHostCaps] = React.useState<
    BreadboardBridgeHostCapabilities | undefined
  >();
  const [workspacePath, setWorkspacePath] = React.useState<string | undefined>();
  const [availableWorkspaces, setAvailableWorkspaces] = React.useState<readonly string[]>([]);
  const workspaceRef = React.useRef<string | undefined>(undefined);
  workspaceRef.current = workspacePath;

  const syncBreadboardHostContext = React.useCallback((ctx: McpUiHostContext | undefined) => {
    if (!ctx) return;
    const extended = ctx as BreadboardBridgeHostContext;
    if (typeof extended.breadboardVisible === 'boolean') {
      setHostVisible(extended.breadboardVisible);
    }
    if (extended.breadboardHost && typeof extended.breadboardHost === 'object') {
      setBridgeHostCaps(extended.breadboardHost);
    }
  }, []);

  const adoptWorkspaces = React.useCallback(
    (payload: ResolvedWorkspacesPayload | null | undefined, options?: { onlyIfUnset?: boolean }) => {
      if (!payload) return;
      if (Array.isArray(payload.availableWorkspaces)) {
        setAvailableWorkspaces(
          payload.availableWorkspaces.filter(
            (value): value is string => typeof value === 'string' && value.length > 0,
          ),
        );
      }
      if (typeof payload.workspacePath === 'string' && payload.workspacePath.trim()) {
        if (options?.onlyIfUnset && workspaceRef.current) return;
        setWorkspacePath(payload.workspacePath.trim());
      }
    },
    [],
  );

  React.useEffect(() => {
    let disposed = false;

    const onToolInput = (params: { readonly arguments?: Record<string, unknown> }) => {
      const candidate = params.arguments?.workspacePath;
      if (typeof candidate === 'string' && candidate.trim()) {
        setWorkspacePath(candidate.trim());
      }
    };

    const onToolResult = (result: CallToolResult) => {
      if (result.isError) return;
      try {
        const parsed = decodeToolPayload<ResolvedWorkspacesPayload>(result, 'open_breadboard');
        adoptWorkspaces(parsed);
      } catch {
        // Non-JSON or text-only tool results are ignored safely.
      }
    };

    const onHostContextChanged = (ctx: McpUiHostContext) => {
      applyHostContextTheme(ctx);
      syncBreadboardHostContext(ctx);
    };

    // Register listeners BEFORE connect() so initial notifications are never missed.
    app.addEventListener('toolinput', onToolInput);
    app.addEventListener('toolresult', onToolResult);
    app.addEventListener('hostcontextchanged', onHostContextChanged);

    // Inside OpenCode Desktop Rune `ui.embed`, Breadboard runs as the top-level
    // document of an isolated CEF tab (`window.parent === window`) and talks to
    // the Psychoscript host via `opencode:message` / `window.opencode.postMessage`.
    // In standard iframe MCP App hosts (`window.parent !== window`), keep the
    // default `PostMessageTransport(window.parent, window.parent)`.
    const isTopLevelEmbed = typeof window !== 'undefined' && window.parent === window;
    const embedTransport = isTopLevelEmbed ? new OpencodeEmbedTransport() : undefined;

    void (embedTransport ? app.connect(embedTransport) : app.connect())
      .then(async () => {
        if (disposed) return;
        const initialHostContext = app.getHostContext();
        applyHostContextTheme(initialHostContext);
        syncBreadboardHostContext(initialHostContext);
        setCapabilities(app.getHostCapabilities());
        setConnected(true);

        if (!workspaceRef.current) {
          try {
            const resolved = await rpc.resolveWorkspaces();
            if (!disposed) adoptWorkspaces(resolved, { onlyIfUnset: true });
          } catch {
            // Leave empty state with manual workspace picker available.
          }
        }
      })
      .catch((err) => {
        if (!disposed) {
          setConnectError(err instanceof Error ? err.message : String(err));
        }
      });

    return () => {
      disposed = true;
      app.removeEventListener('toolinput', onToolInput);
      app.removeEventListener('toolresult', onToolResult);
      app.removeEventListener('hostcontextchanged', onHostContextChanged);
      if (embedTransport) {
        void embedTransport.close();
      }
    };
  }, [app, rpc, adoptWorkspaces, syncBreadboardHostContext]);

  const handleSelectWorkspace = React.useCallback(
    (selected: string) => {
      const trimmed = selected.trim();
      if (!trimmed) return;
      setWorkspacePath(trimmed);
      void rpc
        .resolveWorkspaces(trimmed)
        .then((resolved) => adoptWorkspaces(resolved))
        .catch(() => {
          // BreadboardApp will surface invalid workspace errors via getWorkspaceState.
        });
    },
    [rpc, adoptWorkspaces],
  );

  const sendPrompt = React.useMemo<BreadboardHost['sendPrompt']>(() => {
    if (!capabilities?.message) return undefined;
    return async (text: string): Promise<BreadboardPromptResult> => {
      try {
        const result = await app.sendMessage({
          role: 'user',
          content: [{ type: 'text', text }],
        });
        if (result?.isError) {
          return { sent: false, error: 'Host rejected the chat message.' };
        }
        return { sent: true };
      } catch (err) {
        return {
          sent: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    };
  }, [app, capabilities]);

  const openFile = React.useMemo<BreadboardHost['openFile']>(() => {
    if (!workspacePath || !bridgeHostCaps?.openFile) return undefined;
    return async (
      filePath: string,
      options?: { readonly line?: number },
    ): Promise<BreadboardOpenFileResult> => {
      try {
        const result = await app.request(
          {
            method: BREADBOARD_BRIDGE_METHODS.openFile,
            params: {
              workspacePath,
              filePath,
              ...(options?.line !== undefined ? { line: options.line } : {}),
            },
          } as any,
          BridgeOpenFileResultSchema as any,
        );
        const payload = result as { opened?: boolean; error?: string } | undefined;
        if (payload?.opened === false) {
          return { opened: false, error: payload.error || 'Host could not open this file.' };
        }
        return { opened: true };
      } catch (err) {
        return {
          opened: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    };
  }, [app, workspacePath, bridgeHostCaps]);

  const copyText = React.useMemo<BreadboardHost['copyText']>(() => {
    if (!bridgeHostCaps?.copyText) return undefined;
    return async (text: string): Promise<boolean> => {
      try {
        const result = await app.request(
          {
            method: BREADBOARD_BRIDGE_METHODS.copyText,
            params: { text },
          } as any,
          BridgeCopyTextResultSchema as any,
        );
        return Boolean((result as { copied?: boolean } | undefined)?.copied);
      } catch {
        return false;
      }
    };
  }, [app, bridgeHostCaps]);

  const host = React.useMemo<BreadboardHost>(
    () => ({
      rpc,
      workspacePath,
      visible: connected && hostVisible,
      themeClassName: 'bb-theme-mcp',
      openFile,
      sendPrompt,
      copyText,
      availableWorkspaces,
      onSelectWorkspace: handleSelectWorkspace,
    }),
    [
      rpc,
      workspacePath,
      connected,
      hostVisible,
      openFile,
      sendPrompt,
      copyText,
      availableWorkspaces,
      handleSelectWorkspace,
    ],
  );

  if (connectError) {
    return (
      <div className="bb-root bb-theme-mcp" style={{ padding: 16 }}>
        <div className="bb-center-card">
          <div className="bb-card-title">Failed to connect to MCP host</div>
          <div className="bb-card-desc">{connectError}</div>
        </div>
      </div>
    );
  }

  return <BreadboardApp host={host} />;
}

class BreadboardErrorBoundary extends React.Component<
  { readonly children: React.ReactNode },
  { readonly error: string | null }
> {
  override state = { error: null as string | null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  override render() {
    if (this.state.error) {
      return (
        <div
          style={{
            padding: 16,
            fontFamily: 'var(--font-sans, system-ui, sans-serif)',
            color: 'var(--color-text-primary, #e2e8f0)',
          }}
        >
          <div style={{ fontWeight: 600, marginBottom: 6 }}>Breadboard failed to render</div>
          <div style={{ fontSize: 12, opacity: 0.85, wordBreak: 'break-word' }}>
            {this.state.error}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const mountEl = document.getElementById('root');
if (mountEl) {
  createRoot(mountEl).render(
    <BreadboardErrorBoundary>
      <BreadboardMcpAppRoot />
    </BreadboardErrorBoundary>,
  );
}
