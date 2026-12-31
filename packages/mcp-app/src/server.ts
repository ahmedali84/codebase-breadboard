import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BreadboardService,
  BreadboardServiceError,
  canonicalWorkspacePath,
  DEFAULT_SUMMARY_MAX_EDGES,
  listCachedWorkspaces,
  MAX_SUMMARY_EDGES,
  type BreadboardEngineOptions,
  type BreadboardRpcPayload,
} from '@breadboard/core';
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  ChunkTransferStore,
  DEFAULT_CHUNK_SIZE_BYTES,
  DEFAULT_MAX_INLINE_PAYLOAD_BYTES,
  utf8ByteLength,
} from './chunking.js';

export const BREADBOARD_APP_RESOURCE_URI = 'ui://breadboard/app.html';
export const BREADBOARD_MCP_SERVER_NAME = 'breadboard';
export const BREADBOARD_MCP_SERVER_VERSION = '0.1.0';

export const BREADBOARD_APP_TOOLS = {
  open: 'open_breadboard',
  resolveWorkspaces: 'breadboard_app_resolve_workspaces',
  readChunk: 'breadboard_app_read_chunk',
  checkEnvironment: 'breadboard_app_check_environment',
  getWorkspaceState: 'breadboard_app_get_workspace_state',
  refreshWorkspace: 'breadboard_app_refresh_workspace',
  getGitLog: 'breadboard_app_get_git_log',
  getGitRecency: 'breadboard_app_get_git_recency',
  getUiState: 'breadboard_app_get_ui_state',
  saveUiState: 'breadboard_app_save_ui_state',
  getCommunitySchemes: 'breadboard_app_get_community_schemes',
  deleteCommunityScheme: 'breadboard_app_delete_community_scheme',
} as const;

export interface BreadboardMcpActivityEvent {
  readonly tool: string;
  readonly workspacePath: string | null;
  readonly clientName: string | null;
  readonly schemesChanged?: boolean;
  readonly activatedLensId?: string | null;
  readonly requestedView?: 'map' | 'diff';
  readonly focusRequested?: boolean;
}

export interface BreadboardMcpServerOptions {
  /**
   * Isolated data directory for this MCP server instance. Never shared with
   * other harnesses unless explicitly configured by the caller.
   */
  readonly dataRoot: BreadboardEngineOptions['dataRoot'];
  /**
   * Optional shared `BreadboardService` owned by the caller (for example, a
   * standalone daemon hosting both the web UI and Streamable HTTP MCP).
   * When supplied, `handle.close()` does NOT dispose this service.
   */
  readonly service?: BreadboardService;
  /** Optional activity hook fired after model-visible tools complete. */
  readonly onToolActivity?: (event: BreadboardMcpActivityEvent) => void | Promise<void>;
  /**
   * Optional resolver returning the live standalone Web UI URL (when available).
   * Included in `open_breadboard` responses without ever auto-launching a browser.
   */
  readonly getUiUrl?: () => string | null;
  /** Optional environment detector override (useful for deterministic tests). */
  readonly detectEnvironment?: BreadboardEngineOptions['detectEnvironment'];
  /** Optional HTML loader override (useful in tests or dev hot-reload). */
  readonly loadAppHtml?: () => string;
  /** Optional default workspace fallback when the client advertises no roots. */
  readonly defaultWorkspacePath?: string;
  /**
   * Maximum serialized UTF-8 payload bytes returned inline by an app-only tool
   * before switching to chunked transfer (default 512 KiB).
   */
  readonly maxInlinePayloadBytes?: number;
  /**
   * Maximum UTF-8 bytes per chunk when an app-only tool payload is split across
   * `breadboard_app_read_chunk` calls (default 384 KiB).
   */
  readonly chunkSizeBytes?: number;
}

export interface BreadboardMcpServerHandle {
  readonly server: McpServer;
  readonly service: BreadboardService;
  close(): Promise<void>;
}

const APP_ONLY_META = {
  ui: {
    visibility: ['app'] as Array<'model' | 'app'>,
  },
};

function isExistingDirectory(candidate: string): boolean {
  try {
    return existsSync(candidate) && statSync(candidate).isDirectory();
  } catch {
    return false;
  }
}

function fileUriToDirectory(uri: string): string | null {
  try {
    if (!uri.startsWith('file://')) return null;
    const fsPath = fileURLToPath(uri);
    if (!isExistingDirectory(fsPath)) return null;
    return canonicalWorkspacePath(fsPath);
  } catch {
    return null;
  }
}

function defaultLoadAppHtml(): string {
  const envOverride = process.env.BREADBOARD_APP_HTML?.trim();
  const candidates = [
    envOverride,
    join(dirname(fileURLToPath(import.meta.url)), 'app.html'),
  ].filter((value): value is string => Boolean(value));

  for (const filePath of candidates) {
    if (existsSync(filePath)) {
      return readFileSync(filePath, 'utf-8');
    }
  }

  throw new Error(
    `Breadboard MCP App HTML bundle not found. Checked: ${candidates.join(', ')}. Run "bun run build".`,
  );
}

function okStructuredAppResult<T extends object>(value: T) {
  return {
    content: [] as Array<{ type: 'text'; text: string }>,
    structuredContent: value as unknown as Record<string, unknown>,
  };
}

function errorToolResult(err: unknown) {
  const message =
    err instanceof BreadboardServiceError
      ? `${err.code}: ${err.message}`
      : err instanceof Error
        ? err.message
        : String(err);
  return {
    isError: true,
    content: [{ type: 'text' as const, text: message }],
  };
}

export function createBreadboardMcpServer(
  options: BreadboardMcpServerOptions,
): BreadboardMcpServerHandle {
  const ownsService = !options.service;
  const service =
    options.service ??
    new BreadboardService({
      dataRoot: options.dataRoot,
      detectEnvironment: options.detectEnvironment,
    });
  const loadAppHtml = options.loadAppHtml ?? defaultLoadAppHtml;
  const maxInlinePayloadBytes = Math.max(
    64,
    Math.trunc(options.maxInlinePayloadBytes ?? DEFAULT_MAX_INLINE_PAYLOAD_BYTES),
  );
  const chunkSizeBytes = Math.max(
    32,
    Math.trunc(options.chunkSizeBytes ?? DEFAULT_CHUNK_SIZE_BYTES),
  );
  const chunkStore = new ChunkTransferStore({
    createTransferId: () => randomUUID(),
  });

  const okAppResult = <T extends object>(value: T) => {
    const serialized = JSON.stringify(value);
    if (utf8ByteLength(serialized) <= maxInlinePayloadBytes) {
      return okStructuredAppResult(value);
    }
    const firstChunk = chunkStore.create(serialized, chunkSizeBytes);
    return okStructuredAppResult(firstChunk);
  };

  const server = new McpServer(
    {
      name: BREADBOARD_MCP_SERVER_NAME,
      version: BREADBOARD_MCP_SERVER_VERSION,
    },
    {
      capabilities: {
        resources: {},
        tools: {},
      },
    },
  );

  const recentWorkspaces: string[] = [];
  const rememberWorkspace = (workspacePath: string | null | undefined): string | null => {
    if (!workspacePath) return null;
    const trimmed = workspacePath.trim();
    if (!trimmed || !isExistingDirectory(trimmed)) return null;
    const canonical = canonicalWorkspacePath(trimmed);
    const existingIdx = recentWorkspaces.indexOf(canonical);
    if (existingIdx !== -1) recentWorkspaces.splice(existingIdx, 1);
    recentWorkspaces.unshift(canonical);
    if (recentWorkspaces.length > 10) recentWorkspaces.length = 10;
    return canonical;
  };

  if (options.defaultWorkspacePath) {
    rememberWorkspace(options.defaultWorkspacePath);
  }

  const listClientRootDirectories = async (): Promise<string[]> => {
    try {
      const caps = server.server.getClientCapabilities();
      if (!caps?.roots) return [];
      const result = await server.server.listRoots();
      const dirs: string[] = [];
      for (const root of result.roots ?? []) {
        const dir = fileUriToDirectory(root.uri);
        if (dir && !dirs.includes(dir)) dirs.push(dir);
      }
      return dirs;
    } catch {
      return [];
    }
  };

  const resolveWorkspaces = async (
    explicitWorkspacePath?: string,
  ): Promise<{
    readonly workspacePath: string | null;
    readonly availableWorkspaces: readonly string[];
  }> => {
    const clientRoots = await listClientRootDirectories();
    const explicit = rememberWorkspace(explicitWorkspacePath);
    const cachedWorkspaces = listCachedWorkspaces(options.dataRoot).map(
      (meta) => meta.workspacePath,
    );

    const available: string[] = [];
    const pushUnique = (dir: string | null | undefined) => {
      if (dir && !available.includes(dir)) available.push(dir);
    };

    pushUnique(explicit);
    for (const root of clientRoots) pushUnique(root);
    for (const recent of recentWorkspaces) pushUnique(recent);
    for (const cached of cachedWorkspaces) pushUnique(cached);

    const primary = explicit ?? clientRoots[0] ?? recentWorkspaces[0] ?? null;
    if (primary) rememberWorkspace(primary);

    return {
      workspacePath: primary,
      availableWorkspaces: available,
    };
  };

  const requireResolvedWorkspace = async (explicitWorkspacePath?: string): Promise<string> => {
    if (typeof explicitWorkspacePath === 'string' && explicitWorkspacePath.trim()) {
      const trimmed = explicitWorkspacePath.trim();
      rememberWorkspace(trimmed);
      return trimmed;
    }
    const { workspacePath } = await resolveWorkspaces();
    if (workspacePath) return workspacePath;
    throw new BreadboardServiceError(
      'invalid_workspace',
      'workspacePath is required (no active MCP workspace root was reported by the host).',
      400,
    );
  };

  const emitActivity = async (
    event: Omit<BreadboardMcpActivityEvent, 'clientName'>,
  ): Promise<void> => {
    if (!options.onToolActivity) return;
    let clientName: string | null = null;
    try {
      const info = server.server.getClientVersion();
      if (info && typeof info.name === 'string' && info.name.trim()) {
        clientName = info.name.trim();
      }
    } catch {
      // Ignore if client info is unavailable
    }
    try {
      await options.onToolActivity({ ...event, clientName });
    } catch {
      // Never fail a tool call because of an observer hook
    }
  };

  // 1. UI Resource: single self-contained HTML bundle for the Breadboard side panel
  registerAppResource(
    server,
    'Breadboard Codebase Graph',
    BREADBOARD_APP_RESOURCE_URI,
    {
      description:
        'Interactive vertical breadboard codebase visualizer powered by codebase-memory-mcp (CBM).',
      mimeType: RESOURCE_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () => ({
      contents: [
        {
          uri: BREADBOARD_APP_RESOURCE_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: loadAppHtml(),
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    }),
  );

  // 2. Entrypoint Tool: opens/updates Breadboard for the active workspace.
  //    Keeps CallToolResult compact (< 1 KiB); the app fetches the full graph via app-only tools.
  registerAppTool(
    server,
    BREADBOARD_APP_TOOLS.open,
    {
      title: 'Breadboard',
      description:
        'Open or focus the Breadboard codebase graph in the side panel for the active workspace (or an explicit workspacePath).',
      inputSchema: {
        workspacePath: z
          .string()
          .optional()
          .describe(
            'Optional absolute workspace directory to visualize. Omit to use the active workspace root.',
          ),
        view: z
          .enum(['map', 'diff'])
          .optional()
          .describe('Optional initial graph view ("map" or "diff") when focusing a standalone Breadboard window.'),
      },
      _meta: {
        ui: {
          resourceUri: BREADBOARD_APP_RESOURCE_URI,
          visibility: ['model', 'app'],
        },
      },
    },
    async (args) => {
      try {
        if (
          typeof args.workspacePath === 'string' &&
          args.workspacePath.trim() &&
          !isExistingDirectory(args.workspacePath.trim())
        ) {
          return errorToolResult(
            new BreadboardServiceError(
              'invalid_workspace',
              `Workspace path does not exist: ${args.workspacePath.trim()}`,
              400,
            ),
          );
        }

        const resolved = await resolveWorkspaces(args.workspacePath);
        await emitActivity({
          tool: BREADBOARD_APP_TOOLS.open,
          workspacePath: resolved.workspacePath,
          requestedView: args.view,
          focusRequested: true,
        });
        const uiUrl = options.getUiUrl?.() ?? null;
        const summary = resolved.workspacePath
          ? uiUrl
            ? `Opened Breadboard for ${resolved.workspacePath}. UI: ${uiUrl}`
            : `Opened Breadboard for ${resolved.workspacePath}.`
          : uiUrl
            ? `Opened Breadboard. UI: ${uiUrl} (pass a workspacePath or pick a workspace directory in the app).`
            : 'Opened Breadboard. Pass a workspacePath or pick a workspace directory in the panel.';

        return {
          content: [{ type: 'text' as const, text: summary }],
          structuredContent: {
            workspacePath: resolved.workspacePath,
            availableWorkspaces: resolved.availableWorkspaces,
            ...(uiUrl ? { uiUrl } : {}),
          },
        };
      } catch (err) {
        return errorToolResult(err);
      }
    },
  );

  // 3. Model-Visible Agent Tools (identical semantics to DSH host tools)
  server.registerTool(
    'breadboard_index',
    {
      title: 'Breadboard Index',
      description:
        'Inspect or refresh the managed Breadboard directed CBM code graph index for the current workspace (or an explicit workspacePath).',
      inputSchema: {
        action: z
          .enum(['status', 'refresh'])
          .describe(
            '"status" reads current index state (auto-indexing on first use); "refresh" forces a fresh AST index.',
          ),
        workspacePath: z
          .string()
          .optional()
          .describe('Optional absolute workspace directory. Defaults to the active workspace root.'),
      },
    },
    async (args) => {
      try {
        const workspacePath = await requireResolvedWorkspace(args.workspacePath);
        const value = await service.toolIndex({ action: args.action, workspacePath });
        await emitActivity({
          tool: 'breadboard_index',
          workspacePath: value.workspacePath,
        });
        return {
          content: [{ type: 'text' as const, text: value.summaryText }],
          structuredContent: value as unknown as Record<string, unknown>,
        };
      } catch (err) {
        return errorToolResult(err);
      }
    },
  );

  server.registerTool(
    'breadboard_graph_summary',
    {
      title: 'Breadboard Graph Summary',
      description:
        'Inspect the indexed Breadboard code graph (file pins, wire degrees, optional symbols, file-to-file edges, Git HEAD, and saved custom community schemes). Call this before saving or refreshing a custom community scheme so every file path is exact.',
      inputSchema: {
        workspacePath: z
          .string()
          .optional()
          .describe('Optional absolute workspace directory. Defaults to the active workspace root.'),
        pathPrefix: z
          .string()
          .optional()
          .describe('Optional workspace-relative path prefix to narrow the returned files/edges.'),
        includeSymbols: z
          .boolean()
          .optional()
          .describe('When true, include up to 12 top declarations per file (default false).'),
        includeEdges: z
          .boolean()
          .optional()
          .describe('When true (default), include compact file-to-file dependency edges.'),
        maxEdges: z
          .number()
          .optional()
          .describe(
            `Maximum dependency edges to return (default ${DEFAULT_SUMMARY_MAX_EDGES}, max ${MAX_SUMMARY_EDGES}).`,
          ),
      },
    },
    async (args) => {
      try {
        const workspacePath = await requireResolvedWorkspace(args.workspacePath);
        const value = await service.toolGraphSummary({
          workspacePath,
          pathPrefix: args.pathPrefix,
          includeSymbols: args.includeSymbols,
          includeEdges: args.includeEdges,
          maxEdges: args.maxEdges,
        });
        await emitActivity({
          tool: 'breadboard_graph_summary',
          workspacePath: value.workspacePath,
        });
        return {
          content: [{ type: 'text' as const, text: value.summaryText }],
          structuredContent: value as unknown as Record<string, unknown>,
        };
      } catch (err) {
        return errorToolResult(err);
      }
    },
  );

  server.registerTool(
    'breadboard_save_community_scheme',
    {
      title: 'Save Breadboard Community Scheme',
      description:
        'Create or update a saved custom community scheme for Breadboard. Assigns workspace code files to named colored communities, stores the reusable prompt for 1-click Refresh when files go stale, and activates the lens immediately by default.',
      inputSchema: {
        id: z
          .string()
          .optional()
          .describe(
            'Optional slug id (e.g. "mvc"). Omit to auto-generate from name; pass an existing id to update that scheme in place.',
          ),
        name: z
          .string()
          .describe('Short human-readable lens name shown in the Breadboard Legend (e.g. "MVC Layers").'),
        prompt: z
          .string()
          .optional()
          .describe(
            'The sorting instructions / user prompt saved with this scheme so the Refresh button can re-run it later.',
          ),
        description: z
          .string()
          .optional()
          .describe('Optional concise 1-line summary of the grouping logic.'),
        communities: z
          .array(
            z.object({
              key: z.string().optional(),
              label: z.string(),
              color: z.string().optional(),
              description: z.string().optional(),
            }),
          )
          .describe('Ordered list of community definitions.'),
        assignments: z
          .record(z.string(), z.string())
          .describe('Map of workspace-relative POSIX file path -> community key.'),
        fallbackCommunity: z
          .string()
          .nullable()
          .optional()
          .describe(
            'Optional community key assigned to indexed files not listed in assignments (otherwise they appear as Unassigned).',
          ),
        activate: z
          .boolean()
          .optional()
          .describe('When true (default), activate this lens in the Breadboard side panel right away.'),
        workspacePath: z
          .string()
          .optional()
          .describe('Optional absolute workspace directory. Defaults to the active workspace root.'),
      },
    },
    async (args) => {
      try {
        const workspacePath = await requireResolvedWorkspace(args.workspacePath);
        const value = await service.toolSaveCommunityScheme({
          workspacePath,
          id: args.id,
          name: args.name,
          prompt: args.prompt,
          description: args.description,
          communities: args.communities,
          assignments: args.assignments,
          fallbackCommunity: args.fallbackCommunity,
          activate: args.activate,
        });
        await emitActivity({
          tool: 'breadboard_save_community_scheme',
          workspacePath: value.workspacePath,
          schemesChanged: true,
          activatedLensId: value.activated ? value.lensId : null,
        });
        return {
          content: [{ type: 'text' as const, text: value.summaryText }],
          structuredContent: value as unknown as Record<string, unknown>,
        };
      } catch (err) {
        return errorToolResult(err);
      }
    },
  );

  server.registerTool(
    'breadboard_manage_community_schemes',
    {
      title: 'Manage Breadboard Community Schemes',
      description:
        'List, activate, or delete saved Breadboard custom community schemes (or switch to a built-in lens: coupling, role, recency, off).',
      inputSchema: {
        action: z
          .enum(['list', 'activate', 'delete'])
          .describe(
            '"list" shows saved schemes; "activate" switches the active lens; "delete" removes a custom scheme.',
          ),
        id: z
          .string()
          .optional()
          .describe(
            'Scheme id or lens id (e.g. "mvc", "custom:mvc", or built-in "coupling" | "role" | "recency" | "off" for activate).',
          ),
        workspacePath: z
          .string()
          .optional()
          .describe('Optional absolute workspace directory. Defaults to the active workspace root.'),
      },
    },
    async (args) => {
      try {
        const workspacePath = await requireResolvedWorkspace(args.workspacePath);
        const value = service.toolManageCommunitySchemes({
          workspacePath,
          action: args.action,
          id: args.id,
        });
        await emitActivity({
          tool: 'breadboard_manage_community_schemes',
          workspacePath: value.workspacePath,
          schemesChanged: value.action === 'activate' || value.deleted,
          activatedLensId: value.action === 'activate' || value.deleted ? value.activeLensId : null,
        });
        return {
          content: [{ type: 'text' as const, text: value.summaryText }],
          structuredContent: value as unknown as Record<string, unknown>,
        };
      } catch (err) {
        return errorToolResult(err);
      }
    },
  );

  // 4. App-Only Tools (hidden from LLM; called exclusively by the Breadboard UI iframe)
  registerAppTool(
    server,
    BREADBOARD_APP_TOOLS.resolveWorkspaces,
    {
      title: 'Resolve Workspaces (App)',
      description: 'Resolve active MCP workspace roots and remember a selected workspace directory.',
      inputSchema: {
        workspacePath: z.string().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        if (
          typeof args.workspacePath === 'string' &&
          args.workspacePath.trim() &&
          !isExistingDirectory(args.workspacePath.trim())
        ) {
          return errorToolResult(
            new BreadboardServiceError(
              'invalid_workspace',
              `Workspace path does not exist: ${args.workspacePath.trim()}`,
              400,
            ),
          );
        }
        return okAppResult(await resolveWorkspaces(args.workspacePath));
      } catch (err) {
        return errorToolResult(err);
      }
    },
  );

  registerAppTool(
    server,
    BREADBOARD_APP_TOOLS.readChunk,
    {
      title: 'Read Chunk (App)',
      description: 'Fetch a subsequent chunk of a large chunked Breadboard app RPC payload.',
      inputSchema: {
        transferId: z.string(),
        chunkIndex: z.number().int().nonnegative(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const chunk = chunkStore.read(args.transferId, args.chunkIndex);
        if (!chunk) {
          return errorToolResult(
            new BreadboardServiceError(
              'chunk_not_found',
              'Chunked response expired or was not found. Retry the request.',
              410,
            ),
          );
        }
        return okStructuredAppResult(chunk);
      } catch (err) {
        return errorToolResult(err);
      }
    },
  );

  registerAppTool(
    server,
    BREADBOARD_APP_TOOLS.checkEnvironment,
    {
      title: 'Check Environment (App)',
      description: 'Probe codebase-memory-mcp and git availability.',
      inputSchema: {
        force: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        return okAppResult(await service.checkEnvironment(Boolean(args.force)));
      } catch (err) {
        return errorToolResult(err);
      }
    },
  );

  const registerRpcAppTool = (
    toolName: string,
    title: string,
    endpoint: string,
    inputSchema: z.ZodRawShape,
  ) => {
    registerAppTool(
      server,
      toolName,
      {
        title,
        description: `Breadboard UI RPC: ${endpoint}`,
        inputSchema,
        _meta: APP_ONLY_META,
      },
      async (args) => {
        try {
          const payload = args as BreadboardRpcPayload;
          if (typeof payload.workspacePath === 'string') {
            rememberWorkspace(payload.workspacePath);
          }
          const value = await service.dispatchRpc(endpoint, payload);
          return okAppResult(value as object);
        } catch (err) {
          return errorToolResult(err);
        }
      },
    );
  };

  registerRpcAppTool(
    BREADBOARD_APP_TOOLS.getWorkspaceState,
    'Get Workspace State (App)',
    'getWorkspaceState',
    {
      workspacePath: z.string(),
      autoIndex: z.boolean().optional(),
      wait: z.boolean().optional(),
      graphKind: z.enum(['map', 'diff']).optional(),
      diffBase: z.string().nullable().optional(),
      diffTarget: z.string().nullable().optional(),
    },
  );

  registerRpcAppTool(
    BREADBOARD_APP_TOOLS.refreshWorkspace,
    'Refresh Workspace (App)',
    'refresh',
    {
      workspacePath: z.string(),
      wait: z.boolean().optional(),
      graphKind: z.enum(['map', 'diff']).optional(),
      diffBase: z.string().nullable().optional(),
      diffTarget: z.string().nullable().optional(),
    },
  );

  registerRpcAppTool(BREADBOARD_APP_TOOLS.getGitLog, 'Get Git Log (App)', 'getGitLog', {
    workspacePath: z.string(),
    limit: z.number().int().positive().optional(),
  });

  registerRpcAppTool(
    BREADBOARD_APP_TOOLS.getGitRecency,
    'Get Git Recency (App)',
    'getGitRecency',
    {
      workspacePath: z.string(),
      limit: z.number().int().positive().optional(),
    },
  );

  registerRpcAppTool(BREADBOARD_APP_TOOLS.getUiState, 'Get UI State (App)', 'getUiState', {
    workspacePath: z.string(),
    graphId: z.string(),
  });

  registerRpcAppTool(BREADBOARD_APP_TOOLS.saveUiState, 'Save UI State (App)', 'saveUiState', {
    workspacePath: z.string(),
    graphId: z.string(),
    state: z.record(z.string(), z.unknown()),
  });

  registerRpcAppTool(
    BREADBOARD_APP_TOOLS.getCommunitySchemes,
    'Get Community Schemes (App)',
    'getCommunitySchemes',
    {
      workspacePath: z.string(),
      sinceRevision: z.number().int().nonnegative().optional(),
    },
  );

  registerRpcAppTool(
    BREADBOARD_APP_TOOLS.deleteCommunityScheme,
    'Delete Community Scheme (App)',
    'deleteCommunityScheme',
    {
      workspacePath: z.string(),
      schemeId: z.string(),
    },
  );

  return {
    server,
    service,
    async close() {
      chunkStore.clear();
      if (ownsService) service.dispose();
      await server.close();
    },
  };
}

function parseCliDataDir(argv: readonly string[]): string {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg.startsWith('--data-dir=')) {
      const value = arg.slice('--data-dir='.length).trim();
      if (value) return value;
    } else if (arg === '--data-dir' && argv[i + 1]) {
      const value = argv[i + 1]!.trim();
      if (value) return value;
    }
  }
  const fromEnv = process.env.BREADBOARD_DATA_DIR?.trim() || process.env.PLUGIN_DATA?.trim();
  if (fromEnv) return fromEnv;
  return join(homedir(), '.breadboard-mcp-app');
}

function safeRealpath(filePath: string): string {
  try {
    return realpathSync(filePath);
  } catch {
    return resolve(filePath);
  }
}

export function isDirectCliExecution(
  entryArg: string | undefined = process.argv[1],
  moduleUrl: string = import.meta.url,
): boolean {
  if (!entryArg) return false;
  try {
    return safeRealpath(resolve(entryArg)) === safeRealpath(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
}

const isEmbeddedInHostCli =
  (globalThis as { readonly __BREADBOARD_EMBEDDED_MCP_SERVER__?: boolean })
    .__BREADBOARD_EMBEDDED_MCP_SERVER__ === true;

if (!isEmbeddedInHostCli && isDirectCliExecution()) {
  const dataRoot = parseCliDataDir(process.argv.slice(2));
  const defaultWorkspacePath = process.env.BREADBOARD_WORKSPACE?.trim() || undefined;
  const handle = createBreadboardMcpServer({
    dataRoot,
    defaultWorkspacePath,
  });

  const transport = new StdioServerTransport();
  await handle.server.connect(transport);

  const shutdown = () => {
    void handle.close().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
