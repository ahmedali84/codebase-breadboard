import {
  BreadboardService,
  BreadboardServiceError,
  DEFAULT_SUMMARY_MAX_EDGES,
  formatWorkspaceSummaryText,
  MAX_SUMMARY_EDGES,
  type BreadboardRpcPayload,
} from '@breadboard/core';
import { BREADBOARD_API_PATH, BREADBOARD_PACKAGE_NAME } from './constants.js';
import { getDshPluginDataRoot } from './storage-root.js';

export const name = BREADBOARD_PACKAGE_NAME;
export const inject = ['connection'];

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function resolveSessionWorkspace(ctx: any, agent: any, signal?: AbortSignal): Promise<string> {
  const wd = ctx.get('workingDirectory');
  if (wd && agent) {
    return wd.ensure(agent, signal);
  }
  if (wd && typeof wd.defaultDirectory === 'string') {
    return Promise.resolve(wd.defaultDirectory);
  }
  return Promise.resolve(process.cwd());
}

async function resolveToolWorkspace(
  toolCtx: any,
  args: any,
  exec: any,
): Promise<string> {
  if (typeof args?.workspacePath === 'string' && args.workspacePath.trim()) {
    return args.workspacePath.trim();
  }
  return resolveSessionWorkspace(toolCtx, exec?.agent, exec?.signal);
}

export function apply(ctx: any): void {
  const service = new BreadboardService({
    dataRoot: getDshPluginDataRoot,
  });

  ctx.effect(() => () => {
    service.dispose();
  });

  // 1. Authenticated Fetch route on DSH's shared /api channel
  //    Uses connection.fetch.register (same pattern as @deepseek-ai/dsh-session-log-export)
  //    so HostConnectionService never touches owner.webServer on its own inject scope.
  ctx.connection.fetch.register({
    path: BREADBOARD_API_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (request: Request): Promise<Response> => {
      let body: Record<string, unknown>;
      try {
        body = asObject(await request.json());
      } catch {
        return Response.json(
          { ok: false, error: { code: 'bad_request', message: 'Invalid JSON request body' } },
          { status: 400 },
        );
      }

      const endpoint = typeof body.endpoint === 'string' ? body.endpoint : '';
      const payload = asObject(body.payload) as BreadboardRpcPayload;

      try {
        const value = await service.dispatchRpc(endpoint, payload);
        return Response.json({ ok: true, value });
      } catch (err) {
        if (err instanceof BreadboardServiceError) {
          return Response.json(
            { ok: false, error: { code: err.code, message: err.message } },
            { status: err.status },
          );
        }
        return Response.json(
          {
            ok: false,
            error: {
              code: 'internal',
              message: err instanceof Error ? err.message : String(err),
            },
          },
          { status: 500 },
        );
      }
    },
  });

  // 2. Human slash command: /breadboard [status|refresh]
  ctx.inject(['commands'], (cmdCtx: any) => {
    cmdCtx.effect(() =>
      cmdCtx.commands.register({
        name: 'breadboard',
        description: 'Open the Breadboard codebase graph in the side panel or refresh its CBM index',
        input: {
          hint: '[status|refresh]',
        },
        handler: async (invocation: any) => {
          const arg = String(invocation.rawInput ?? '').trim().toLowerCase();
          if (arg !== '' && arg !== 'status' && arg !== 'refresh') {
            return {
              kind: 'error',
              text: 'Usage: /breadboard [status|refresh]',
            };
          }

          const workspacePath = await resolveSessionWorkspace(cmdCtx, invocation.agent, invocation.signal);
          const state =
            arg === 'refresh'
              ? await service.engine.refreshWorkspace(workspacePath, { wait: true })
              : await service.engine.getWorkspaceState(workspacePath, { autoIndex: true, wait: false });

          return {
            kind: 'success',
            text: formatWorkspaceSummaryText(state),
          };
        },
      }),
    );
  });

  // 3. Agent Tools delegating to the shared BreadboardService
  ctx.inject(['tools'], (toolCtx: any) => {
    toolCtx.effect(() =>
      toolCtx.tools.register({
        name: 'breadboard_index',
        description:
          'Inspect or refresh the managed Breadboard directed CBM code graph index for the current workspace (or an explicit workspacePath).',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            action: {
              type: 'string',
              enum: ['status', 'refresh'],
              description: '"status" reads current index state (auto-indexing on first use); "refresh" forces a fresh AST index.',
            },
            workspacePath: {
              type: 'string',
              description: 'Optional absolute workspace directory. Defaults to the current session working directory.',
            },
          },
          required: ['action'],
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              workspacePath: { type: 'string' },
              graphName: { type: 'string' },
              graphKind: { type: 'string' },
              status: { type: 'string' },
              isGitRepo: { type: 'boolean' },
              headCommit: { oneOf: [{ type: 'string' }, { type: 'null' }] },
              indexedCommit: { oneOf: [{ type: 'string' }, { type: 'null' }] },
              stale: { type: 'boolean' },
              durationMs: { oneOf: [{ type: 'number' }, { type: 'null' }] },
              summaryText: { type: 'string' },
              stats: {
                oneOf: [
                  {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      totalNodes: { type: 'number' },
                      fileCount: { type: 'number' },
                      symbolCount: { type: 'number' },
                      edgeCount: { type: 'number' },
                      symbolEdgeCount: { type: 'number' },
                      orphanCount: { type: 'number' },
                      communityCount: { type: 'number' },
                      railCount: { type: 'number' },
                    },
                  },
                  { type: 'null' },
                ],
              },
              error: { oneOf: [{ type: 'string' }, { type: 'null' }] },
            },
            required: ['workspacePath', 'graphName', 'graphKind', 'status', 'isGitRepo', 'stale', 'summaryText'],
          },
          render: (_args: unknown, value: any) => [
            {
              type: 'text',
              text: typeof value?.summaryText === 'string' ? value.summaryText : JSON.stringify(value),
            },
          ],
        },
        isConcurrencySafe: (args: any) => args?.action === 'status',
        async execute(args: any, exec: any) {
          const workspacePath = await resolveToolWorkspace(toolCtx, args, exec);
          return service.toolIndex({ action: args?.action, workspacePath });
        },
      }),
    );

    toolCtx.effect(() =>
      toolCtx.tools.register({
        name: 'breadboard_graph_summary',
        description:
          'Inspect the indexed Breadboard code graph (file pins, wire degrees, optional symbols, file-to-file edges, Git HEAD, and saved custom community schemes). Call this before saving or refreshing a custom community scheme so every file path is exact.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            workspacePath: {
              type: 'string',
              description:
                'Optional absolute workspace directory. Defaults to the current session working directory.',
            },
            pathPrefix: {
              type: 'string',
              description: 'Optional workspace-relative path prefix to narrow the returned files/edges.',
            },
            includeSymbols: {
              type: 'boolean',
              description: 'When true, include up to 12 top declarations per file (default false).',
            },
            includeEdges: {
              type: 'boolean',
              description: 'When true (default), include compact file-to-file dependency edges.',
            },
            maxEdges: {
              type: 'number',
              description: `Maximum dependency edges to return (default ${DEFAULT_SUMMARY_MAX_EDGES}, max ${MAX_SUMMARY_EDGES}).`,
            },
          },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              workspacePath: { type: 'string' },
              status: { type: 'string' },
              headCommit: { oneOf: [{ type: 'string' }, { type: 'null' }] },
              builtAt: { oneOf: [{ type: 'string' }, { type: 'null' }] },
              activeLensId: { type: 'string' },
              fileCount: { type: 'number' },
              edgeCount: { type: 'number' },
              edgesTruncated: { type: 'boolean' },
              files: { type: 'array' },
              edges: { type: 'array' },
              schemes: { type: 'array' },
              summaryText: { type: 'string' },
            },
            required: [
              'workspacePath',
              'status',
              'activeLensId',
              'fileCount',
              'edgeCount',
              'edgesTruncated',
              'files',
              'edges',
              'schemes',
              'summaryText',
            ],
          },
          render: (_args: unknown, value: any) => [
            {
              type: 'text',
              text: typeof value?.summaryText === 'string' ? value.summaryText : JSON.stringify(value),
            },
          ],
        },
        isConcurrencySafe: () => true,
        async execute(args: any, exec: any) {
          const workspacePath = await resolveToolWorkspace(toolCtx, args, exec);
          return service.toolGraphSummary({
            workspacePath,
            pathPrefix: args?.pathPrefix,
            includeSymbols: args?.includeSymbols,
            includeEdges: args?.includeEdges,
            maxEdges: args?.maxEdges,
          });
        },
      }),
    );

    toolCtx.effect(() =>
      toolCtx.tools.register({
        name: 'breadboard_save_community_scheme',
        description:
          'Create or update a saved custom community scheme for Breadboard. Assigns workspace code files to named colored communities, stores the reusable prompt for 1-click Refresh when files go stale, and activates the lens immediately by default.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: {
              type: 'string',
              description:
                'Optional slug id (e.g. "mvc"). Omit to auto-generate from name; pass an existing id to update that scheme in place.',
            },
            name: {
              type: 'string',
              description: 'Short human-readable lens name shown in the Breadboard Legend (e.g. "MVC Layers").',
            },
            prompt: {
              type: 'string',
              description:
                'The sorting instructions / user prompt saved with this scheme so the Refresh button can re-run it later.',
            },
            description: {
              type: 'string',
              description: 'Optional concise 1-line summary of the grouping logic.',
            },
            communities: {
              type: 'array',
              description: 'Ordered list of community definitions.',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  key: {
                    type: 'string',
                    description: 'Stable slug key referenced in assignments (auto-derived from label if omitted).',
                  },
                  label: {
                    type: 'string',
                    description: 'Display name shown in the Legend and Active Node Bar.',
                  },
                  color: {
                    type: 'string',
                    description: 'Optional #RRGGBB hex color (auto-assigned from palette if omitted).',
                  },
                  description: {
                    type: 'string',
                    description: 'Optional hover tooltip describing what belongs in this community.',
                  },
                },
                required: ['label'],
              },
            },
            assignments: {
              type: 'object',
              description: 'Map of workspace-relative POSIX file path -> community key.',
              additionalProperties: { type: 'string' },
            },
            fallbackCommunity: {
              oneOf: [{ type: 'string' }, { type: 'null' }],
              description:
                'Optional community key assigned to indexed files not listed in assignments (otherwise they appear as Unassigned).',
            },
            activate: {
              type: 'boolean',
              description: 'When true (default), activate this lens in the Breadboard side panel right away.',
            },
            workspacePath: {
              type: 'string',
              description:
                'Optional absolute workspace directory. Defaults to the current session working directory.',
            },
          },
          required: ['name', 'communities', 'assignments'],
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              workspacePath: { type: 'string' },
              id: { type: 'string' },
              lensId: { type: 'string' },
              name: { type: 'string' },
              created: { type: 'boolean' },
              activated: { type: 'boolean' },
              countsByCommunity: { type: 'array' },
              unassignedCount: { type: 'number' },
              unknownPaths: { type: 'array' },
              summaryText: { type: 'string' },
            },
            required: [
              'workspacePath',
              'id',
              'lensId',
              'name',
              'created',
              'activated',
              'countsByCommunity',
              'unassignedCount',
              'unknownPaths',
              'summaryText',
            ],
          },
          render: (_args: unknown, value: any) => [
            {
              type: 'text',
              text: typeof value?.summaryText === 'string' ? value.summaryText : JSON.stringify(value),
            },
          ],
        },
        isConcurrencySafe: () => false,
        async execute(args: any, exec: any) {
          const workspacePath = await resolveToolWorkspace(toolCtx, args, exec);
          return service.toolSaveCommunityScheme({
            workspacePath,
            id: args?.id,
            name: args?.name,
            prompt: args?.prompt,
            description: args?.description,
            communities: args?.communities,
            assignments: args?.assignments,
            fallbackCommunity: args?.fallbackCommunity,
            activate: args?.activate,
          });
        },
      }),
    );

    toolCtx.effect(() =>
      toolCtx.tools.register({
        name: 'breadboard_manage_community_schemes',
        description:
          'List, activate, or delete saved Breadboard custom community schemes (or switch to a built-in lens: coupling, role, recency, off).',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            action: {
              type: 'string',
              enum: ['list', 'activate', 'delete'],
              description: '"list" shows saved schemes; "activate" switches the active lens; "delete" removes a custom scheme.',
            },
            id: {
              type: 'string',
              description:
                'Scheme id or lens id (e.g. "mvc", "custom:mvc", or built-in "coupling" | "role" | "recency" | "off" for activate).',
            },
            workspacePath: {
              type: 'string',
              description:
                'Optional absolute workspace directory. Defaults to the current session working directory.',
            },
          },
          required: ['action'],
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              workspacePath: { type: 'string' },
              action: { type: 'string' },
              activeLensId: { type: 'string' },
              deleted: { type: 'boolean' },
              schemes: { type: 'array' },
              summaryText: { type: 'string' },
            },
            required: ['workspacePath', 'action', 'activeLensId', 'deleted', 'schemes', 'summaryText'],
          },
          render: (_args: unknown, value: any) => [
            {
              type: 'text',
              text: typeof value?.summaryText === 'string' ? value.summaryText : JSON.stringify(value),
            },
          ],
        },
        isConcurrencySafe: (args: any) => args?.action === 'list',
        async execute(args: any, exec: any) {
          const workspacePath = await resolveToolWorkspace(toolCtx, args, exec);
          return service.toolManageCommunitySchemes({
            workspacePath,
            action: args?.action,
            id: args?.id,
          });
        },
      }),
    );
  });
}
