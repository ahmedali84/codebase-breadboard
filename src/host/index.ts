import { existsSync } from 'node:fs';
import {
  computeCustomSchemeStaleness,
  withLensPreference,
} from '../shared/lenses.js';
import {
  BREADBOARD_API_PATH,
  BREADBOARD_PACKAGE_NAME,
  customLensId,
  isValidCommunityLensId,
  normalizeLensPreference,
  parseCustomLensId,
  type CommunityLensId,
  type DeleteCommunitySchemeResponse,
  type GraphUiStateResponse,
  type ProjectedGraph,
  type WorkspaceCommunitySchemesResponse,
  type WorkspaceGraphResponse,
} from '../shared/types.js';
import { BreadboardEngine } from './cbm-runner.js';
import {
  deleteCustomCommunityScheme,
  normalizeSchemeIdInput,
  readCommunitySchemes,
  saveCustomCommunityScheme,
  type CustomCommunityInput,
} from './communities.js';
import {
  computeGitRecency,
  DEFAULT_GIT_LOG_LIMIT,
  DEFAULT_GIT_RECENCY_LIMIT,
  listGitCommits,
} from './git-diff.js';
import { normalizePosixPath } from './projection.js';
import {
  canonicalWorkspacePath,
  resolveWorkspaceStorage,
  type WorkspaceStoragePaths,
} from './storage.js';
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
  readonly sinceRevision?: unknown;
  readonly schemeId?: unknown;
}

interface WorkspaceSchemeSync {
  revision: number;
  activationRevision: number;
  activatedLensId: CommunityLensId | null;
}

const DEFAULT_SUMMARY_MAX_EDGES = 300;
const MAX_SUMMARY_EDGES = 2000;
const MAX_SUMMARY_SYMBOLS_PER_FILE = 12;

function collectGraphFilePaths(graph: ProjectedGraph | null): string[] {
  if (!graph) return [];
  const paths: string[] = [];
  for (const rail of graph.rails) {
    for (const section of rail.sections) {
      for (const pin of section.pins) paths.push(pin.filePath);
    }
  }
  return paths.sort((a, b) => a.localeCompare(b));
}

function buildGraphSummaryResult(
  state: WorkspaceGraphResponse,
  paths: WorkspaceStoragePaths,
  options: {
    readonly pathPrefix?: string;
    readonly includeSymbols: boolean;
    readonly includeEdges: boolean;
    readonly maxEdges: number;
  },
) {
  const graph = state.graph;
  const uiState = readGraphUiState(paths.uiStateJsonPath, 'standard');
  const activeLensId = normalizeLensPreference(uiState.lens).lensId;
  const schemes = readCommunitySchemes(paths.communitiesJsonPath);

  const rawPrefix = options.pathPrefix ? normalizePosixPath(options.pathPrefix) : '';
  const files: Array<{
    readonly filePath: string;
    readonly rail: string;
    readonly inDegree: number;
    readonly outDegree: number;
    readonly symbolCount: number;
    readonly symbols?: readonly string[];
  }> = [];
  const includedSet = new Set<string>();

  if (graph) {
    for (const rail of graph.rails) {
      for (const section of rail.sections) {
        for (const pin of section.pins) {
          if (rawPrefix && !pin.filePath.startsWith(rawPrefix)) continue;
          includedSet.add(pin.filePath);
          const entry: {
            filePath: string;
            rail: string;
            inDegree: number;
            outDegree: number;
            symbolCount: number;
            symbols?: string[];
          } = {
            filePath: pin.filePath,
            rail: pin.railId,
            inDegree: pin.inDegree,
            outDegree: pin.outDegree,
            symbolCount: pin.symbolCount,
          };
          if (options.includeSymbols && pin.symbols.length > 0) {
            entry.symbols = pin.symbols
              .slice(0, MAX_SUMMARY_SYMBOLS_PER_FILE)
              .map((sym) => `${sym.label} (${sym.kind})`);
          }
          files.push(entry);
        }
      }
    }
  }

  const allEdges =
    graph && options.includeEdges
      ? graph.edges.filter((edge) =>
          rawPrefix ? includedSet.has(edge.source) || includedSet.has(edge.target) : true,
        )
      : [];
  const edgesTruncated = allEdges.length > options.maxEdges;
  const edges = (edgesTruncated ? allEdges.slice(0, options.maxEdges) : allEdges).map((edge) => ({
    source: edge.source,
    target: edge.target,
    weight: edge.weight,
  }));

  const schemeSummaries = schemes.map((scheme) => {
    const staleness = graph
      ? computeCustomSchemeStaleness(scheme, graph, state.headCommit)
      : null;
    return {
      id: scheme.id,
      lensId: customLensId(scheme.id),
      name: scheme.name,
      prompt: scheme.prompt,
      communityCount: scheme.communities.length,
      communities: scheme.communities.map((c) => `${c.key} (${c.label})`),
      isStale: staleness?.isStale ?? false,
      staleReason: staleness?.reason ?? null,
      updatedAt: scheme.updatedAt,
    };
  });

  const lines: string[] = [
    `Breadboard Graph Summary (${state.workspacePath})`,
    `Status: ${state.status} · Active lens: ${activeLensId}${state.headCommit ? ` · HEAD ${state.headCommit.slice(0, 7)}` : ''}`,
    `Files (${files.length}${rawPrefix ? ` matching "${rawPrefix}"` : ''}):`,
    ...files.map(
      (f) =>
        `  - ${f.filePath} (in:${f.inDegree} out:${f.outDegree} syms:${f.symbolCount}${
          f.symbols && f.symbols.length > 0 ? ` · ${f.symbols.join(', ')}` : ''
        })`,
    ),
  ];

  if (options.includeEdges && edges.length > 0) {
    lines.push(`Edges (${edges.length}${edgesTruncated ? ` of ${allEdges.length}, truncated` : ''}):`);
    for (const edge of edges) {
      lines.push(`  - ${edge.source} -> ${edge.target} (w:${edge.weight})`);
    }
  }

  if (schemeSummaries.length > 0) {
    lines.push(`Saved custom community schemes (${schemeSummaries.length}):`);
    for (const s of schemeSummaries) {
      lines.push(
        `  - ${s.id} ("${s.name}"): [${s.communities.join(', ')}]${
          s.isStale ? ` · STALE (${s.staleReason ?? 'updated'})` : ' · up to date'
        }`,
      );
    }
  } else {
    lines.push('Saved custom community schemes: none');
  }

  return {
    workspacePath: state.workspacePath,
    status: state.status,
    headCommit: state.headCommit,
    builtAt: graph?.builtAt ?? null,
    activeLensId,
    fileCount: files.length,
    edgeCount: edges.length,
    edgesTruncated,
    files,
    edges,
    schemes: schemeSummaries,
    summaryText: lines.join('\n'),
  };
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
  const schemeSyncByWorkspace = new Map<string, WorkspaceSchemeSync>();

  const getSchemeSync = (workspaceKey: string): WorkspaceSchemeSync => {
    let entry = schemeSyncByWorkspace.get(workspaceKey);
    if (!entry) {
      entry = { revision: 0, activationRevision: 0, activatedLensId: null };
      schemeSyncByWorkspace.set(workspaceKey, entry);
    }
    return entry;
  };

  const bumpSchemeSync = (workspaceKey: string, activatedLensId?: CommunityLensId): WorkspaceSchemeSync => {
    const entry = getSchemeSync(workspaceKey);
    entry.revision += 1;
    if (activatedLensId !== undefined) {
      entry.activationRevision += 1;
      entry.activatedLensId = activatedLensId;
    }
    return entry;
  };

  const activateLensInUiState = (
    paths: WorkspaceStoragePaths,
    lensId: CommunityLensId,
  ): WorkspaceSchemeSync => {
    const current = readGraphUiState(paths.uiStateJsonPath, 'standard');
    const next = withLensPreference(current, {
      ...normalizeLensPreference(current.lens),
      lensId,
    });
    writeGraphUiState(paths.uiStateJsonPath, 'standard', next);
    return bumpSchemeSync(paths.workspaceKey, lensId);
  };

  ctx.effect(() => () => {
    engine.dispose();
    schemeSyncByWorkspace.clear();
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

        if (endpoint === 'getCommunitySchemes') {
          const workspacePath = workspacePathOf(payload);
          if (!workspacePath || !existsSync(workspacePath)) {
            return invalidWorkspaceResponse(workspacePath);
          }

          let sinceRevision: number | null = null;
          if (payload.sinceRevision !== undefined && payload.sinceRevision !== null) {
            if (
              typeof payload.sinceRevision !== 'number' ||
              !Number.isInteger(payload.sinceRevision) ||
              payload.sinceRevision < 0
            ) {
              return Response.json(
                {
                  ok: false,
                  error: {
                    code: 'invalid_revision',
                    message: 'sinceRevision must be a non-negative integer',
                  },
                },
                { status: 400 },
              );
            }
            sinceRevision = payload.sinceRevision;
          }

          const paths = resolveWorkspaceStorage(workspacePath);
          const sync = getSchemeSync(paths.workspaceKey);
          if (sinceRevision !== null && sinceRevision === sync.revision) {
            const value: WorkspaceCommunitySchemesResponse = {
              workspacePath: paths.workspacePath,
              changed: false,
              revision: sync.revision,
              activationRevision: sync.activationRevision,
              activatedLensId: sync.activatedLensId,
            };
            return Response.json({ ok: true, value });
          }

          const schemes = readCommunitySchemes(paths.communitiesJsonPath);
          const value: WorkspaceCommunitySchemesResponse = {
            workspacePath: paths.workspacePath,
            changed: true,
            revision: sync.revision,
            activationRevision: sync.activationRevision,
            activatedLensId: sync.activatedLensId,
            schemes,
          };
          return Response.json({ ok: true, value });
        }

        if (endpoint === 'deleteCommunityScheme') {
          const workspacePath = workspacePathOf(payload);
          if (!workspacePath || !existsSync(workspacePath)) {
            return invalidWorkspaceResponse(workspacePath);
          }
          const rawSchemeId = typeof payload.schemeId === 'string' ? payload.schemeId.trim() : '';
          const normalizedId = normalizeSchemeIdInput(rawSchemeId);
          if (!normalizedId) {
            return Response.json(
              { ok: false, error: { code: 'invalid_scheme_id', message: 'schemeId is invalid' } },
              { status: 400 },
            );
          }

          const paths = resolveWorkspaceStorage(workspacePath);
          const removal = deleteCustomCommunityScheme(paths.communitiesJsonPath, normalizedId);
          let sync = getSchemeSync(paths.workspaceKey);
          if (removal.deleted) {
            const currentUi = readGraphUiState(paths.uiStateJsonPath, 'standard');
            const currentLens = normalizeLensPreference(currentUi.lens).lensId;
            if (currentLens === customLensId(normalizedId)) {
              sync = activateLensInUiState(paths, 'coupling');
            } else {
              sync = bumpSchemeSync(paths.workspaceKey);
            }
          }

          const value: DeleteCommunitySchemeResponse = {
            workspacePath: paths.workspacePath,
            deleted: removal.deleted,
            revision: sync.revision,
            activationRevision: sync.activationRevision,
            activatedLensId: sync.activatedLensId,
            schemes: removal.schemes,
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
          const workspacePath =
            typeof args?.workspacePath === 'string' && args.workspacePath.trim()
              ? args.workspacePath.trim()
              : await resolveSessionWorkspace(toolCtx, exec.agent, exec.signal);

          if (!existsSync(workspacePath)) {
            throw new Error(`Workspace path does not exist: ${workspacePath}`);
          }

          const state = await engine.getWorkspaceState(workspacePath, {
            autoIndex: true,
            wait: true,
          });
          const paths = resolveWorkspaceStorage(state.workspacePath);
          const rawMaxEdges =
            typeof args?.maxEdges === 'number' && Number.isFinite(args.maxEdges)
              ? Math.trunc(args.maxEdges)
              : DEFAULT_SUMMARY_MAX_EDGES;
          const maxEdges = Math.min(MAX_SUMMARY_EDGES, Math.max(0, rawMaxEdges));

          return buildGraphSummaryResult(state, paths, {
            pathPrefix: typeof args?.pathPrefix === 'string' ? args.pathPrefix : undefined,
            includeSymbols: Boolean(args?.includeSymbols),
            includeEdges: args?.includeEdges !== false,
            maxEdges,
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
          const workspacePath =
            typeof args?.workspacePath === 'string' && args.workspacePath.trim()
              ? args.workspacePath.trim()
              : await resolveSessionWorkspace(toolCtx, exec.agent, exec.signal);

          if (!existsSync(workspacePath)) {
            throw new Error(`Workspace path does not exist: ${workspacePath}`);
          }

          const state = await engine.getWorkspaceState(workspacePath, {
            autoIndex: true,
            wait: true,
          });
          const paths = resolveWorkspaceStorage(state.workspacePath);
          const sourceFiles = collectGraphFilePaths(state.graph);

          const saved = saveCustomCommunityScheme(
            paths.communitiesJsonPath,
            {
              id: typeof args?.id === 'string' ? args.id : undefined,
              name: typeof args?.name === 'string' ? args.name : '',
              prompt: typeof args?.prompt === 'string' ? args.prompt : undefined,
              description: typeof args?.description === 'string' ? args.description : undefined,
              communities: Array.isArray(args?.communities)
                ? (args.communities as CustomCommunityInput[])
                : [],
              assignments: asObject(args?.assignments) as Record<string, string>,
              fallbackCommunity:
                typeof args?.fallbackCommunity === 'string' ? args.fallbackCommunity : null,
            },
            {
              sourceCommit: state.headCommit,
              sourceIndexedAt: state.graph?.builtAt ?? null,
              sourceFiles,
            },
          );

          const lensId = customLensId(saved.scheme.id);
          const activate = args?.activate !== false;
          if (activate) {
            activateLensInUiState(paths, lensId);
          } else {
            bumpSchemeSync(paths.workspaceKey);
          }

          const lines: string[] = [
            `${saved.created ? 'Created' : 'Updated'} custom community scheme "${saved.scheme.name}" (id: ${saved.scheme.id})${activate ? ' and activated it in Breadboard.' : '.'}`,
            ...saved.countsByCommunity.map(
              (entry) => `  - ${entry.label} (${entry.key}, ${entry.color}): ${entry.fileCount} files`,
            ),
          ];
          if (saved.unassignedCount > 0) {
            lines.push(`  - Unassigned: ${saved.unassignedCount} files`);
          }
          if (saved.unknownPaths.length > 0) {
            const preview = saved.unknownPaths.slice(0, 10).join(', ');
            lines.push(
              `Ignored ${saved.unknownPaths.length} path(s) not in the indexed code graph: ${preview}${
                saved.unknownPaths.length > 10 ? ` (+${saved.unknownPaths.length - 10} more)` : ''
              }`,
            );
          }

          return {
            workspacePath: state.workspacePath,
            id: saved.scheme.id,
            lensId,
            name: saved.scheme.name,
            created: saved.created,
            activated: activate,
            countsByCommunity: saved.countsByCommunity,
            unassignedCount: saved.unassignedCount,
            unknownPaths: saved.unknownPaths,
            summaryText: lines.join('\n'),
          };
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
          const action =
            args?.action === 'activate' || args?.action === 'delete' ? args.action : 'list';
          const workspacePath =
            typeof args?.workspacePath === 'string' && args.workspacePath.trim()
              ? args.workspacePath.trim()
              : await resolveSessionWorkspace(toolCtx, exec.agent, exec.signal);

          if (!existsSync(workspacePath)) {
            throw new Error(`Workspace path does not exist: ${workspacePath}`);
          }

          const paths = resolveWorkspaceStorage(workspacePath);
          let schemes = readCommunitySchemes(paths.communitiesJsonPath);
          let activeLensId = normalizeLensPreference(
            readGraphUiState(paths.uiStateJsonPath, 'standard').lens,
          ).lensId;
          let deleted = false;
          let headline = '';

          if (action === 'activate') {
            const rawTarget = typeof args?.id === 'string' ? args.id.trim() : '';
            if (!rawTarget) {
              throw new Error('Action "activate" requires "id" (scheme id or built-in lens id).');
            }
            let targetLensId: CommunityLensId | null = null;
            if (isValidCommunityLensId(rawTarget)) {
              const customId = parseCustomLensId(rawTarget);
              if (customId !== null) {
                if (!schemes.some((s) => s.id === customId)) {
                  throw new Error(`Custom community scheme "${customId}" does not exist.`);
                }
              }
              targetLensId = rawTarget;
            } else {
              const schemeId = normalizeSchemeIdInput(rawTarget);
              if (!schemeId || !schemes.some((s) => s.id === schemeId)) {
                throw new Error(
                  `Unknown lens or custom community scheme "${rawTarget}". Built-ins: coupling, role, recency, off.`,
                );
              }
              targetLensId = customLensId(schemeId);
            }
            activateLensInUiState(paths, targetLensId);
            activeLensId = targetLensId;
            headline = `Activated Breadboard lens "${targetLensId}".`;
          } else if (action === 'delete') {
            const rawTarget = typeof args?.id === 'string' ? args.id.trim() : '';
            const schemeId = normalizeSchemeIdInput(rawTarget);
            if (!schemeId) {
              throw new Error('Action "delete" requires a valid custom scheme "id".');
            }
            const removal = deleteCustomCommunityScheme(paths.communitiesJsonPath, schemeId);
            deleted = removal.deleted;
            schemes = removal.schemes;
            if (removal.deleted) {
              if (activeLensId === customLensId(schemeId)) {
                activateLensInUiState(paths, 'coupling');
                activeLensId = 'coupling';
              } else {
                bumpSchemeSync(paths.workspaceKey);
              }
              headline = `Deleted custom community scheme "${schemeId}".`;
            } else {
              headline = `Custom community scheme "${schemeId}" was not found.`;
            }
          } else {
            headline = `Active Breadboard lens: ${activeLensId}`;
          }

          const summaries = schemes.map((scheme) => ({
            id: scheme.id,
            lensId: customLensId(scheme.id),
            name: scheme.name,
            prompt: scheme.prompt,
            communityCount: scheme.communities.length,
            updatedAt: scheme.updatedAt,
          }));

          const lines = [headline];
          if (summaries.length === 0) {
            lines.push('Saved custom schemes: none');
          } else {
            lines.push(`Saved custom schemes (${summaries.length}):`);
            for (const s of summaries) {
              const marker = activeLensId === s.lensId ? ' [active]' : '';
              lines.push(`  - ${s.id}: "${s.name}" (${s.communityCount} groups)${marker}`);
            }
          }

          return {
            workspacePath: paths.workspacePath,
            action,
            activeLensId,
            deleted,
            schemes: summaries,
            summaryText: lines.join('\n'),
          };
        },
      }),
    );
  });
}
