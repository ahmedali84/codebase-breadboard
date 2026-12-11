import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BreadboardService,
  BreadboardServiceError,
  canonicalWorkspacePath,
  DEFAULT_SUMMARY_MAX_EDGES,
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

export const BREADBOARD_APP_RESOURCE_URI = 'ui://breadboard/app.html';
export const BREADBOARD_MCP_SERVER_NAME = 'breadboard';
export const BREADBOARD_MCP_SERVER_VERSION = '0.1.0';

export const BREADBOARD_APP_TOOLS = {
  open: 'open_breadboard',
  resolveWorkspaces: 'breadboard_app_resolve_workspaces',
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

export interface BreadboardMcpServerOptions {
  /**
   * Isolated data directory for this MCP server instance (for example,
   * `${PLUGIN_DATA}` in Antigravity). Never shared with other harnesses unless
   * explicitly configured by the caller.
   */
  readonly dataRoot: BreadboardEngineOptions['dataRoot'];
  /** Optional environment detector override (useful for deterministic tests). */
  readonly detectEnvironment?: BreadboardEngineOptions['detectEnvironment'];
  /** Optional HTML loader override (useful in tests or dev hot-reload). */
  readonly loadAppHtml?: () => string;
  /** Optional default workspace fallback when the client advertises no roots. */
  readonly defaultWorkspacePath?: string;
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
    `Breadboard MCP App HTML bundle not found. Checked: ${candidates.join(', ')}. Run "bun run build:antigravity".`,
  );
}

function okAppResult<T extends object>(value: T) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(value) }],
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
  const service = new BreadboardService({
    dataRoot: options.dataRoot,
    detectEnvironment: options.detectEnvironment,
  });
  const loadAppHtml = options.loadAppHtml ?? defaultLoadAppHtml;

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

    const available: string[] = [];
    const pushUnique = (dir: string | null) => {
      if (dir && !available.includes(dir)) available.push(dir);
    };

    pushUnique(explicit);
    for (const root of clientRoots) pushUnique(root);
    for (const recent of recentWorkspaces) pushUnique(recent);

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

  // 2. Entrypoint Tool: opens/updates Breadboard in the right-side auxiliary pane
  //    Keeps CallToolResult tiny (< 1 KiB) so it stays well below Antigravity's 1 MiB
  //    trajectory step cap; the app fetches the full graph via app-only tools.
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
      },
      _meta: {
        ui: {
          resourceUri: BREADBOARD_APP_RESOURCE_URI,
          visibility: ['model', 'app'],
        },
        'com.google.antigravity/ui': {
          entrypoints: [{ type: 'aux_pane', title: 'Breadboard' }],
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
        const summary = resolved.workspacePath
          ? `Opened Breadboard for ${resolved.workspacePath}.`
          : 'Opened Breadboard. Pass a workspacePath or pick a workspace directory in the panel.';

        return {
          content: [{ type: 'text' as const, text: summary }],
          structuredContent: {
            workspacePath: resolved.workspacePath,
            availableWorkspaces: resolved.availableWorkspaces,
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
      service.dispose();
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

if (isDirectCliExecution()) {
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
