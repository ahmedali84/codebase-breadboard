import { existsSync } from 'node:fs';
import {
  BREADBOARD_API_PATH,
  BREADBOARD_PACKAGE_NAME,
  type GraphUiStateResponse,
  type WorkspaceGraphResponse,
} from '../shared/types.js';
import { BreadboardEngine } from './cbm-runner.js';
import {
  computeGitRecency,
  DEFAULT_GIT_LOG_LIMIT,
  DEFAULT_GIT_RECENCY_LIMIT,
  listGitCommits,
} from './git-diff.js';
import { canonicalWorkspacePath, resolveWorkspaceStorage } from './storage.js';
import { readGraphUiState, writeGraphUiState } from './ui-state.js';

export const name = BREADBOARD_PACKAGE_NAME;
export const inject = ['connection'];

const GRAPH_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

interface RpcPayload {
  readonly workspacePath?: string;
  readonly graphId?: string;
  readonly state?: unknown;
  readonly autoIndex?: boolean;
  readonly wait?: boolean;
  readonly force?: boolean;
  readonly filePath?: string;
  readonly graphKind?: string;
  readonly diffBase?: string | null;
  readonly diffTarget?: string | null;
  readonly limit?: unknown;
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function workspacePathOf(payload: RpcPayload): string {
  return typeof payload.workspacePath === 'string' ? payload.workspacePath.trim() : '';
}

function invalidWorkspaceResponse(workspacePath: string): Response {
  return Response.json(
    {
      ok: false,
      error: {
        code: 'invalid_workspace',
        message: workspacePath
          ? `Workspace path does not exist: ${workspacePath}`
          : 'workspacePath is required',
      },
    },
    { status: 400 },
  );
}

function formatSummaryText(state: WorkspaceGraphResponse): string {
  const lines: string[] = [
    `Breadboard (${state.graphName} · ${state.graphKind})`,
    `Workspace: ${state.workspacePath}`,
    `Status: ${state.status}${state.progress ? ` (${state.progress})` : ''}`,
  ];
  if (state.isGitRepo) {
    const head = state.headCommit ? state.headCommit.slice(0, 7) : 'unborn';
    const indexed = state.indexedCommit ? state.indexedCommit.slice(0, 7) : 'none';
    lines.push(`Git: HEAD ${head} · Indexed ${indexed}${state.stale ? ' (refreshing)' : ''}`);
  } else {
    lines.push('Git: not a git repository (Diff graphs unavailable)');
  }
  if (state.graph) {
    const s = state.graph.stats;
    lines.push(
      `Graph: ${s.railCount} rails · ${s.fileCount} files · ${s.symbolCount} symbols · ${s.edgeCount} directed edges · ${s.communityCount} communities · ${s.orphanCount} orphans`,
    );
  }
  if (state.durationMs !== null) {
    lines.push(`Last indexed in ${state.durationMs}ms`);
  }
  if (state.error) {
    lines.push(`Error: ${state.error}`);
  }
  return lines.join('\n');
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

export function apply(ctx: any): void {
  const engine = new BreadboardEngine();

  ctx.effect(() => () => {
    engine.dispose();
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
      const payload = asObject(body.payload) as RpcPayload;

      try {
        if (endpoint === 'checkEnvironment') {
          const env = await engine.checkEnvironment(Boolean(payload.force));
          return Response.json({ ok: true, value: env });
        }

        if (endpoint === 'getWorkspaceState' || endpoint === 'refresh') {
          const workspacePath = workspacePathOf(payload);
          if (!workspacePath || !existsSync(workspacePath)) {
            return invalidWorkspaceResponse(workspacePath);
          }

          if (payload.graphKind !== undefined && payload.graphKind !== 'map' && payload.graphKind !== 'diff') {
            return Response.json(
              {
                ok: false,
                error: {
                  code: 'invalid_graph_kind',
                  message: 'graphKind must be "map" or "diff"',
                },
              },
              { status: 400 },
            );
          }
          if (
            payload.diffBase !== undefined &&
            payload.diffBase !== null &&
            typeof payload.diffBase !== 'string'
          ) {
            return Response.json(
              {
                ok: false,
                error: { code: 'invalid_diff_range', message: 'diffBase must be a string' },
              },
              { status: 400 },
            );
          }
          if (
            payload.diffTarget !== undefined &&
            payload.diffTarget !== null &&
            typeof payload.diffTarget !== 'string'
          ) {
            return Response.json(
              {
                ok: false,
                error: { code: 'invalid_diff_range', message: 'diffTarget must be a string' },
              },
              { status: 400 },
            );
          }

          const graphKind = payload.graphKind === 'diff' ? 'diff' : 'map';
          const viewOptions = {
            graphKind,
            diffBase: typeof payload.diffBase === 'string' ? payload.diffBase : undefined,
            diffTarget: typeof payload.diffTarget === 'string' ? payload.diffTarget : null,
          } as const;

          const value =
            endpoint === 'refresh'
              ? await engine.refreshWorkspace(workspacePath, {
                  wait: Boolean(payload.wait),
                  ...viewOptions,
                })
              : await engine.getWorkspaceState(workspacePath, {
                  autoIndex: payload.autoIndex !== false,
                  wait: Boolean(payload.wait),
                  ...viewOptions,
                });

          return Response.json({ ok: true, value });
        }

        if (endpoint === 'getGitLog') {
          const workspacePath = workspacePathOf(payload);
          if (!workspacePath || !existsSync(workspacePath)) {
            return invalidWorkspaceResponse(workspacePath);
          }

          let limit = DEFAULT_GIT_LOG_LIMIT;
          if (payload.limit !== undefined && payload.limit !== null) {
            if (
              typeof payload.limit !== 'number' ||
              !Number.isInteger(payload.limit) ||
              payload.limit < 1
            ) {
              return Response.json(
                {
                  ok: false,
                  error: { code: 'invalid_limit', message: 'limit must be a positive integer' },
                },
                { status: 400 },
              );
            }
            limit = payload.limit;
          }

          const value = await listGitCommits(canonicalWorkspacePath(workspacePath), { limit });
          return Response.json({ ok: true, value });
        }

        if (endpoint === 'getGitRecency') {
          const workspacePath = workspacePathOf(payload);
          if (!workspacePath || !existsSync(workspacePath)) {
            return invalidWorkspaceResponse(workspacePath);
          }

          let maxCommits = DEFAULT_GIT_RECENCY_LIMIT;
          if (payload.limit !== undefined && payload.limit !== null) {
            if (
              typeof payload.limit !== 'number' ||
              !Number.isInteger(payload.limit) ||
              payload.limit < 1
            ) {
              return Response.json(
                {
                  ok: false,
                  error: { code: 'invalid_limit', message: 'limit must be a positive integer' },
                },
                { status: 400 },
              );
            }
            maxCommits = payload.limit;
          }

          const value = await computeGitRecency(canonicalWorkspacePath(workspacePath), {
            maxCommits,
          });
          return Response.json({ ok: true, value });
        }

        if (endpoint === 'getUiState' || endpoint === 'saveUiState') {
          const workspacePath = workspacePathOf(payload);
          if (!workspacePath || !existsSync(workspacePath)) {
            return invalidWorkspaceResponse(workspacePath);
          }
          const graphId = typeof payload.graphId === 'string' ? payload.graphId.trim() : '';
          if (
            !GRAPH_ID_PATTERN.test(graphId) ||
            graphId === '__proto__' ||
            graphId === 'constructor' ||
            graphId === 'prototype'
          ) {
            return Response.json(
              { ok: false, error: { code: 'invalid_graph_id', message: 'graphId is invalid' } },
              { status: 400 },
            );
          }

          const paths = resolveWorkspaceStorage(workspacePath);
          if (endpoint === 'getUiState') {
            const value: GraphUiStateResponse = {
              graphId,
              state: readGraphUiState(paths.uiStateJsonPath, graphId),
            };
            return Response.json({ ok: true, value });
          }

          if (!payload.state || typeof payload.state !== 'object' || Array.isArray(payload.state)) {
            return Response.json(
              { ok: false, error: { code: 'invalid_state', message: 'state must be an object' } },
              { status: 400 },
            );
          }
          const value: GraphUiStateResponse = {
            graphId,
            state: writeGraphUiState(paths.uiStateJsonPath, graphId, payload.state),
          };
          return Response.json({ ok: true, value });
        }

        return Response.json(
          { ok: false, error: { code: 'not_found', message: `Unknown breadboard endpoint: ${endpoint}` } },
          { status: 404 },
        );
      } catch (err) {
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
              ? await engine.refreshWorkspace(workspacePath, { wait: true })
              : await engine.getWorkspaceState(workspacePath, { autoIndex: true, wait: false });

          return {
            kind: 'success',
            text: formatSummaryText(state),
          };
        },
      }),
    );
  });

  // 3. Agent Tool mirroring Host engine operations (one operation, two callers)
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
          const action = args?.action === 'refresh' ? 'refresh' : 'status';
          const workspacePath =
            typeof args?.workspacePath === 'string' && args.workspacePath.trim()
              ? args.workspacePath.trim()
              : await resolveSessionWorkspace(toolCtx, exec.agent, exec.signal);

          if (!existsSync(workspacePath)) {
            throw new Error(`Workspace path does not exist: ${workspacePath}`);
          }

          const state =
            action === 'refresh'
              ? await engine.refreshWorkspace(workspacePath, { wait: true })
              : await engine.getWorkspaceState(workspacePath, { autoIndex: true, wait: true });

          return {
            workspacePath: state.workspacePath,
            graphName: state.graphName,
            graphKind: state.graphKind,
            status: state.status,
            isGitRepo: state.isGitRepo,
            headCommit: state.headCommit,
            indexedCommit: state.indexedCommit,
            stale: state.stale,
            durationMs: state.durationMs,
            stats: state.graph ? state.graph.stats : null,
            error: state.error,
            summaryText: formatSummaryText(state),
          };
        },
      }),
    );
  });
}
