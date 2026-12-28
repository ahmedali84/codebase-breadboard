import { existsSync } from 'node:fs';
import {
  BreadboardEngine,
  type BreadboardEngineOptions,
} from './cbm-runner.js';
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
import {
  computeCustomSchemeStaleness,
  withLensPreference,
} from './lenses.js';
import { normalizePosixPath } from './projection.js';
import {
  canonicalWorkspacePath,
  resolveWorkspaceStorage,
  type DataRootInput,
  type WorkspaceStoragePaths,
} from './storage.js';
import {
  customLensId,
  isValidCommunityLensId,
  normalizeLensPreference,
  parseCustomLensId,
  type CommunityLensId,
  type DeleteCommunitySchemeResponse,
  type EnvironmentDiagnostics,
  type GraphUiStateResponse,
  type ProjectedGraph,
  type WorkspaceCommunitySchemesResponse,
  type WorkspaceGitLogResponse,
  type WorkspaceGitRecencyResponse,
  type WorkspaceGraphResponse,
} from './types.js';
import { readGraphUiState, writeGraphUiState } from './ui-state.js';

const GRAPH_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
export const DEFAULT_SUMMARY_MAX_EDGES = 300;
export const MAX_SUMMARY_EDGES = 2000;
const MAX_SUMMARY_SYMBOLS_PER_FILE = 12;

export class BreadboardServiceError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'BreadboardServiceError';
    this.code = code;
    this.status = status;
  }
}

export interface BreadboardRpcPayload {
  readonly workspacePath?: unknown;
  readonly graphId?: unknown;
  readonly state?: unknown;
  readonly autoIndex?: unknown;
  readonly wait?: unknown;
  readonly force?: unknown;
  readonly graphKind?: unknown;
  readonly diffBase?: unknown;
  readonly diffTarget?: unknown;
  readonly limit?: unknown;
  readonly sinceRevision?: unknown;
  readonly schemeId?: unknown;
}

interface WorkspaceSchemeSync {
  revision: number;
  activationRevision: number;
  activatedLensId: CommunityLensId | null;
}

export interface BreadboardServiceOptions extends BreadboardEngineOptions {}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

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

export function formatWorkspaceSummaryText(state: WorkspaceGraphResponse): string {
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

/**
 * Harness-agnostic Breadboard backend service.
 *
 * Owns one isolated `dataRoot`, a `BreadboardEngine` instance, and live
 * scheme-sync revisions, serving both UI RPC requests and LLM agent tools
 * from any desktop harness (DSH, OpenCode, MCP App hosts, etc.).
 */
export class BreadboardService {
  readonly engine: BreadboardEngine;
  private readonly dataRoot: DataRootInput;
  private readonly schemeSyncByWorkspace = new Map<string, WorkspaceSchemeSync>();

  constructor(options: BreadboardServiceOptions) {
    this.dataRoot = options.dataRoot;
    this.engine = new BreadboardEngine(options);
  }

  dispose(): void {
    this.engine.dispose();
    this.schemeSyncByWorkspace.clear();
  }

  private requireWorkspace(rawWorkspacePath: unknown): string {
    const workspacePath = typeof rawWorkspacePath === 'string' ? rawWorkspacePath.trim() : '';
    if (!workspacePath || !existsSync(workspacePath)) {
      throw new BreadboardServiceError(
        'invalid_workspace',
        workspacePath
          ? `Workspace path does not exist: ${workspacePath}`
          : 'workspacePath is required',
        400,
      );
    }
    return workspacePath;
  }

  private resolveStorage(workspacePath: string): WorkspaceStoragePaths {
    return resolveWorkspaceStorage(workspacePath, this.dataRoot);
  }

  private getSchemeSync(paths: WorkspaceStoragePaths): WorkspaceSchemeSync {
    const key = paths.rootDir;
    let entry = this.schemeSyncByWorkspace.get(key);
    if (!entry) {
      entry = { revision: 0, activationRevision: 0, activatedLensId: null };
      this.schemeSyncByWorkspace.set(key, entry);
    }
    return entry;
  }

  private bumpSchemeSync(
    paths: WorkspaceStoragePaths,
    activatedLensId?: CommunityLensId,
  ): WorkspaceSchemeSync {
    const entry = this.getSchemeSync(paths);
    entry.revision += 1;
    if (activatedLensId !== undefined) {
      entry.activationRevision += 1;
      entry.activatedLensId = activatedLensId;
    }
    return entry;
  }

  private activateLensInUiState(
    paths: WorkspaceStoragePaths,
    lensId: CommunityLensId,
  ): WorkspaceSchemeSync {
    const current = readGraphUiState(paths.uiStateJsonPath, 'standard');
    const next = withLensPreference(current, {
      ...normalizeLensPreference(current.lens),
      lensId,
    });
    writeGraphUiState(paths.uiStateJsonPath, 'standard', next);
    return this.bumpSchemeSync(paths, lensId);
  }

  /**
   * Bump in-memory scheme sync revisions for a workspace whose `communities.json`
   * / `ui-state.json` was updated externally (e.g. by a separate stdio MCP process
   * sharing the same `dataRoot`), so live UI pollers pick up the change immediately.
   */
  notifyExternalSchemeUpdate(
    workspacePath: string,
    activatedLensId?: CommunityLensId | null,
  ): WorkspaceSchemeSync {
    const resolved = this.requireWorkspace(workspacePath);
    const paths = this.resolveStorage(resolved);
    if (activatedLensId && isValidCommunityLensId(activatedLensId)) {
      return this.bumpSchemeSync(paths, activatedLensId);
    }
    return this.bumpSchemeSync(paths);
  }

  checkEnvironment(force = false): Promise<EnvironmentDiagnostics> {
    return this.engine.checkEnvironment(force);
  }

  async getWorkspaceState(payload: BreadboardRpcPayload): Promise<WorkspaceGraphResponse> {
    const workspacePath = this.requireWorkspace(payload.workspacePath);
    const viewOptions = this.parseViewOptions(payload);
    return this.engine.getWorkspaceState(workspacePath, {
      autoIndex: payload.autoIndex !== false,
      wait: Boolean(payload.wait),
      ...viewOptions,
    });
  }

  async refreshWorkspace(payload: BreadboardRpcPayload): Promise<WorkspaceGraphResponse> {
    const workspacePath = this.requireWorkspace(payload.workspacePath);
    const viewOptions = this.parseViewOptions(payload);
    return this.engine.refreshWorkspace(workspacePath, {
      wait: Boolean(payload.wait),
      ...viewOptions,
    });
  }

  private parseViewOptions(payload: BreadboardRpcPayload) {
    if (
      payload.graphKind !== undefined &&
      payload.graphKind !== 'map' &&
      payload.graphKind !== 'diff'
    ) {
      throw new BreadboardServiceError(
        'invalid_graph_kind',
        'graphKind must be "map" or "diff"',
        400,
      );
    }
    if (
      payload.diffBase !== undefined &&
      payload.diffBase !== null &&
      typeof payload.diffBase !== 'string'
    ) {
      throw new BreadboardServiceError('invalid_diff_range', 'diffBase must be a string', 400);
    }
    if (
      payload.diffTarget !== undefined &&
      payload.diffTarget !== null &&
      typeof payload.diffTarget !== 'string'
    ) {
      throw new BreadboardServiceError('invalid_diff_range', 'diffTarget must be a string', 400);
    }

    return {
      graphKind: payload.graphKind === 'diff' ? ('diff' as const) : ('map' as const),
      diffBase: typeof payload.diffBase === 'string' ? payload.diffBase : undefined,
      diffTarget: typeof payload.diffTarget === 'string' ? payload.diffTarget : null,
    };
  }

  private parsePositiveLimit(rawLimit: unknown, fallback: number): number {
    if (rawLimit === undefined || rawLimit === null) return fallback;
    if (typeof rawLimit !== 'number' || !Number.isInteger(rawLimit) || rawLimit < 1) {
      throw new BreadboardServiceError('invalid_limit', 'limit must be a positive integer', 400);
    }
    return rawLimit;
  }

  async getGitLog(payload: BreadboardRpcPayload): Promise<WorkspaceGitLogResponse> {
    const workspacePath = this.requireWorkspace(payload.workspacePath);
    const limit = this.parsePositiveLimit(payload.limit, DEFAULT_GIT_LOG_LIMIT);
    return listGitCommits(canonicalWorkspacePath(workspacePath), { limit });
  }

  async getGitRecency(payload: BreadboardRpcPayload): Promise<WorkspaceGitRecencyResponse> {
    const workspacePath = this.requireWorkspace(payload.workspacePath);
    const maxCommits = this.parsePositiveLimit(payload.limit, DEFAULT_GIT_RECENCY_LIMIT);
    return computeGitRecency(canonicalWorkspacePath(workspacePath), { maxCommits });
  }

  private requireGraphId(rawGraphId: unknown): string {
    const graphId = typeof rawGraphId === 'string' ? rawGraphId.trim() : '';
    if (
      !GRAPH_ID_PATTERN.test(graphId) ||
      graphId === '__proto__' ||
      graphId === 'constructor' ||
      graphId === 'prototype'
    ) {
      throw new BreadboardServiceError('invalid_graph_id', 'graphId is invalid', 400);
    }
    return graphId;
  }

  getUiState(payload: BreadboardRpcPayload): GraphUiStateResponse {
    const workspacePath = this.requireWorkspace(payload.workspacePath);
    const graphId = this.requireGraphId(payload.graphId);
    const paths = this.resolveStorage(workspacePath);
    return {
      graphId,
      state: readGraphUiState(paths.uiStateJsonPath, graphId),
    };
  }

  saveUiState(payload: BreadboardRpcPayload): GraphUiStateResponse {
    const workspacePath = this.requireWorkspace(payload.workspacePath);
    const graphId = this.requireGraphId(payload.graphId);
    if (!payload.state || typeof payload.state !== 'object' || Array.isArray(payload.state)) {
      throw new BreadboardServiceError('invalid_state', 'state must be an object', 400);
    }
    const paths = this.resolveStorage(workspacePath);
    return {
      graphId,
      state: writeGraphUiState(paths.uiStateJsonPath, graphId, payload.state),
    };
  }

  getCommunitySchemes(payload: BreadboardRpcPayload): WorkspaceCommunitySchemesResponse {
    const workspacePath = this.requireWorkspace(payload.workspacePath);
    let sinceRevision: number | null = null;
    if (payload.sinceRevision !== undefined && payload.sinceRevision !== null) {
      if (
        typeof payload.sinceRevision !== 'number' ||
        !Number.isInteger(payload.sinceRevision) ||
        payload.sinceRevision < 0
      ) {
        throw new BreadboardServiceError(
          'invalid_revision',
          'sinceRevision must be a non-negative integer',
          400,
        );
      }
      sinceRevision = payload.sinceRevision;
    }

    const paths = this.resolveStorage(workspacePath);
    const sync = this.getSchemeSync(paths);
    if (sinceRevision !== null && sinceRevision === sync.revision) {
      return {
        workspacePath: paths.workspacePath,
        changed: false,
        revision: sync.revision,
        activationRevision: sync.activationRevision,
        activatedLensId: sync.activatedLensId,
      };
    }

    const schemes = readCommunitySchemes(paths.communitiesJsonPath);
    return {
      workspacePath: paths.workspacePath,
      changed: true,
      revision: sync.revision,
      activationRevision: sync.activationRevision,
      activatedLensId: sync.activatedLensId,
      schemes,
    };
  }

  deleteCommunityScheme(payload: BreadboardRpcPayload): DeleteCommunitySchemeResponse {
    const workspacePath = this.requireWorkspace(payload.workspacePath);
    const rawSchemeId = typeof payload.schemeId === 'string' ? payload.schemeId.trim() : '';
    const normalizedId = normalizeSchemeIdInput(rawSchemeId);
    if (!normalizedId) {
      throw new BreadboardServiceError('invalid_scheme_id', 'schemeId is invalid', 400);
    }

    const paths = this.resolveStorage(workspacePath);
    const removal = deleteCustomCommunityScheme(paths.communitiesJsonPath, normalizedId);
    let sync = this.getSchemeSync(paths);
    if (removal.deleted) {
      const currentUi = readGraphUiState(paths.uiStateJsonPath, 'standard');
      const currentLens = normalizeLensPreference(currentUi.lens).lensId;
      if (currentLens === customLensId(normalizedId)) {
        sync = this.activateLensInUiState(paths, 'coupling');
      } else {
        sync = this.bumpSchemeSync(paths);
      }
    }

    return {
      workspacePath: paths.workspacePath,
      deleted: removal.deleted,
      revision: sync.revision,
      activationRevision: sync.activationRevision,
      activatedLensId: sync.activatedLensId,
      schemes: removal.schemes,
    };
  }

  /** Dispatch one UI RPC endpoint by name (used by HTTP/Cordis and MCP App adapters). */
  async dispatchRpc(endpoint: string, payload: BreadboardRpcPayload): Promise<unknown> {
    switch (endpoint) {
      case 'checkEnvironment':
        return this.checkEnvironment(Boolean(payload.force));
      case 'getWorkspaceState':
        return this.getWorkspaceState(payload);
      case 'refresh':
        return this.refreshWorkspace(payload);
      case 'getGitLog':
        return this.getGitLog(payload);
      case 'getGitRecency':
        return this.getGitRecency(payload);
      case 'getUiState':
        return this.getUiState(payload);
      case 'saveUiState':
        return this.saveUiState(payload);
      case 'getCommunitySchemes':
        return this.getCommunitySchemes(payload);
      case 'deleteCommunityScheme':
        return this.deleteCommunityScheme(payload);
      default:
        throw new BreadboardServiceError('not_found', `Unknown breadboard endpoint: ${endpoint}`, 404);
    }
  }

  // ── Agent Tool Operations ────────────────────────────────────────────────

  async toolIndex(args: {
    readonly action?: unknown;
    readonly workspacePath: string;
  }) {
    const action = args.action === 'refresh' ? 'refresh' : 'status';
    const workspacePath = this.requireWorkspace(args.workspacePath);
    const state =
      action === 'refresh'
        ? await this.engine.refreshWorkspace(workspacePath, { wait: true })
        : await this.engine.getWorkspaceState(workspacePath, { autoIndex: true, wait: true });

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
      summaryText: formatWorkspaceSummaryText(state),
    };
  }

  async toolGraphSummary(args: {
    readonly workspacePath: string;
    readonly pathPrefix?: unknown;
    readonly includeSymbols?: unknown;
    readonly includeEdges?: unknown;
    readonly maxEdges?: unknown;
  }) {
    const workspacePath = this.requireWorkspace(args.workspacePath);
    const state = await this.engine.getWorkspaceState(workspacePath, {
      autoIndex: true,
      wait: true,
    });
    const paths = this.resolveStorage(state.workspacePath);
    const rawMaxEdges =
      typeof args.maxEdges === 'number' && Number.isFinite(args.maxEdges)
        ? Math.trunc(args.maxEdges)
        : DEFAULT_SUMMARY_MAX_EDGES;
    const maxEdges = Math.min(MAX_SUMMARY_EDGES, Math.max(0, rawMaxEdges));

    return buildGraphSummaryResult(state, paths, {
      pathPrefix: typeof args.pathPrefix === 'string' ? args.pathPrefix : undefined,
      includeSymbols: Boolean(args.includeSymbols),
      includeEdges: args.includeEdges !== false,
      maxEdges,
    });
  }

  async toolSaveCommunityScheme(args: {
    readonly workspacePath: string;
    readonly id?: unknown;
    readonly name?: unknown;
    readonly prompt?: unknown;
    readonly description?: unknown;
    readonly communities?: unknown;
    readonly assignments?: unknown;
    readonly fallbackCommunity?: unknown;
    readonly activate?: unknown;
  }) {
    const workspacePath = this.requireWorkspace(args.workspacePath);
    const state = await this.engine.getWorkspaceState(workspacePath, {
      autoIndex: true,
      wait: true,
    });
    const paths = this.resolveStorage(state.workspacePath);
    const sourceFiles = collectGraphFilePaths(state.graph);

    const saved = saveCustomCommunityScheme(
      paths.communitiesJsonPath,
      {
        id: typeof args.id === 'string' ? args.id : undefined,
        name: typeof args.name === 'string' ? args.name : '',
        prompt: typeof args.prompt === 'string' ? args.prompt : undefined,
        description: typeof args.description === 'string' ? args.description : undefined,
        communities: Array.isArray(args.communities)
          ? (args.communities as CustomCommunityInput[])
          : [],
        assignments: asObject(args.assignments) as Record<string, string>,
        fallbackCommunity:
          typeof args.fallbackCommunity === 'string' ? args.fallbackCommunity : null,
      },
      {
        sourceCommit: state.headCommit,
        sourceIndexedAt: state.graph?.builtAt ?? null,
        sourceFiles,
      },
    );

    const lensId = customLensId(saved.scheme.id);
    const activate = args.activate !== false;
    if (activate) {
      this.activateLensInUiState(paths, lensId);
    } else {
      this.bumpSchemeSync(paths);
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
  }

  toolManageCommunitySchemes(args: {
    readonly workspacePath: string;
    readonly action?: unknown;
    readonly id?: unknown;
  }) {
    const action =
      args.action === 'activate' || args.action === 'delete' ? args.action : 'list';
    const workspacePath = this.requireWorkspace(args.workspacePath);
    const paths = this.resolveStorage(workspacePath);
    let schemes = readCommunitySchemes(paths.communitiesJsonPath);
    let activeLensId = normalizeLensPreference(
      readGraphUiState(paths.uiStateJsonPath, 'standard').lens,
    ).lensId;
    let deleted = false;
    let headline = '';

    if (action === 'activate') {
      const rawTarget = typeof args.id === 'string' ? args.id.trim() : '';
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
      this.activateLensInUiState(paths, targetLensId);
      activeLensId = targetLensId;
      headline = `Activated Breadboard lens "${targetLensId}".`;
    } else if (action === 'delete') {
      const rawTarget = typeof args.id === 'string' ? args.id.trim() : '';
      const schemeId = normalizeSchemeIdInput(rawTarget);
      if (!schemeId) {
        throw new Error('Action "delete" requires a valid custom scheme "id".');
      }
      const removal = deleteCustomCommunityScheme(paths.communitiesJsonPath, schemeId);
      deleted = removal.deleted;
      schemes = removal.schemes;
      if (removal.deleted) {
        if (activeLensId === customLensId(schemeId)) {
          this.activateLensInUiState(paths, 'coupling');
          activeLensId = 'coupling';
        } else {
          this.bumpSchemeSync(paths);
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
  }
}
