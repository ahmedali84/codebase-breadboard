import {
  applyDiffOverlay,
  customLensId,
  emptyDiffCounts,
  emptyGraphUiState,
  normalizeGraphUiState,
  type BreadboardDiffInfo,
  type BreadboardGraphUiState,
  type CustomCommunityScheme,
  type DeleteCommunitySchemeResponse,
  type EnvironmentDiagnostics,
  type GitDiffEntry,
  type GitDiffHunk,
  type GitDiffStatus,
  type GraphUiStateResponse,
  type WorkspaceCommunitySchemesResponse,
  type WorkspaceGitLogResponse,
  type WorkspaceGitRecencyResponse,
  type WorkspaceGraphResponse,
} from '@breadboard/core/shared';
import type { BreadboardPromptResult, BreadboardRpc, GraphViewOptions } from '@breadboard/ui';
import type { DemoDiffPayload, DemoSnapshot } from './snapshot-types.js';

const FULL_SHA_RE = /^[0-9a-f]{40,64}$/i;
const HEAD_TILDE_RE = /^HEAD~(\d+)$/i;
const REFRESH_ID_RE = /\(id:\s*"([^"]+)"\)/;

export interface DemoControllerOptions {
  readonly storage?: Storage | null;
  readonly storageKey?: string;
  readonly refreshDelayMs?: number;
}

export interface DemoController {
  readonly rpc: BreadboardRpc;
  readonly sendPrompt: (text: string) => Promise<BreadboardPromptResult>;
  readonly openFileUrl: (filePath: string, line?: number) => string;
  readonly resetAll: () => void;
  readonly dispose: () => void;
}

function formatRevisionForLabel(revision: string): string {
  return FULL_SHA_RE.test(revision) ? revision.slice(0, 7) : revision;
}

export function formatDemoRangeLabel(base: string, target: string | null): string {
  const baseLabel = formatRevisionForLabel(base);
  return target ? `${baseLabel}..${formatRevisionForLabel(target)}` : `${baseLabel} → working tree`;
}

/** Resolve `HEAD`, `HEAD~N`, short SHA, or full SHA against the demo snapshot's commit window. */
export function resolveDemoCommitSha(snapshot: DemoSnapshot, rawRevision: string): string | null {
  const trimmed = rawRevision.trim();
  if (!trimmed) return null;
  if (trimmed === 'HEAD') return snapshot.commits[0]?.sha ?? snapshot.headCommit;
  const tilde = HEAD_TILDE_RE.exec(trimmed);
  if (tilde) {
    const offset = Number(tilde[1]);
    return snapshot.commits[offset]?.sha ?? null;
  }
  const lower = trimmed.toLowerCase();
  for (const commit of snapshot.commits) {
    if (
      commit.sha.toLowerCase() === lower ||
      commit.shortSha.toLowerCase() === lower ||
      commit.sha.toLowerCase().startsWith(lower)
    ) {
      return commit.sha;
    }
  }
  return null;
}

function toHunkMap(
  record: Readonly<Record<string, readonly GitDiffHunk[]>>,
): ReadonlyMap<string, readonly GitDiffHunk[]> {
  const map = new Map<string, readonly GitDiffHunk[]>();
  for (const [path, list] of Object.entries(record)) {
    map.set(path, list);
  }
  return map;
}

/**
 * Compose a commit-range diff (`base..HEAD`) with the simulated working-tree
 * diff (`HEAD..WORKTREE`) so any `Custom range…` ending in `Working tree`
 * resolves accurately in the browser.
 */
export function composeDiffPayloads(
  baseToHead: DemoDiffPayload,
  headToWorktree: DemoDiffPayload,
): DemoDiffPayload {
  const statusByPath = new Map<string, GitDiffStatus>();
  const hunksByPath = new Map<string, GitDiffHunk[]>();

  for (const entry of baseToHead.entries) {
    statusByPath.set(entry.path, entry.status);
  }
  for (const [path, list] of Object.entries(baseToHead.hunks)) {
    hunksByPath.set(path, [...list]);
  }

  for (const entry of headToWorktree.entries) {
    const prev = statusByPath.get(entry.path);
    if (entry.status === 'added') {
      if (prev === 'deleted') {
        statusByPath.set(entry.path, 'modified');
      } else {
        statusByPath.set(entry.path, 'added');
      }
      hunksByPath.delete(entry.path);
      continue;
    }

    if (entry.status === 'deleted') {
      if (prev === 'added') {
        statusByPath.delete(entry.path);
      } else {
        statusByPath.set(entry.path, 'deleted');
      }
      hunksByPath.delete(entry.path);
      continue;
    }

    // modified in working tree
    if (prev !== 'added') {
      statusByPath.set(entry.path, 'modified');
      const wtHunks = headToWorktree.hunks[entry.path];
      if (wtHunks && wtHunks.length > 0) {
        const existing = hunksByPath.get(entry.path) ?? [];
        hunksByPath.set(entry.path, [...existing, ...wtHunks]);
      }
    }
  }

  const entries: GitDiffEntry[] = [...statusByPath.entries()]
    .map(([path, status]) => ({ path, status }))
    .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' }));

  const hunks: Record<string, readonly GitDiffHunk[]> = {};
  for (const [path, list] of hunksByPath) {
    if (statusByPath.get(path) === 'modified' && list.length > 0) {
      hunks[path] = list;
    }
  }

  return { entries, hunks };
}

function readStoredStates(
  storage: Storage | null,
  storageKey: string,
): Record<string, BreadboardGraphUiState> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, BreadboardGraphUiState> = {};
    for (const [graphId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        out[graphId] = normalizeGraphUiState(value as Partial<BreadboardGraphUiState>);
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeStoredStates(
  storage: Storage | null,
  storageKey: string,
  states: Readonly<Record<string, BreadboardGraphUiState>>,
): void {
  if (!storage) return;
  try {
    storage.setItem(storageKey, JSON.stringify(states));
  } catch {
    // Ignore quota or private-mode storage errors
  }
}

function resolveBrowserStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function createDemoController(
  snapshot: DemoSnapshot,
  options: DemoControllerOptions = {},
): DemoController {
  const storage = options.storage === undefined ? resolveBrowserStorage() : options.storage;
  const storageKey =
    options.storageKey ?? `bb-demo-ui-state:v${snapshot.version}:${snapshot.headCommit.slice(0, 7)}`;
  const refreshDelayMs = options.refreshDelayMs ?? 850;

  let uiStates: Record<string, BreadboardGraphUiState> = readStoredStates(storage, storageKey);
  let schemes: CustomCommunityScheme[] = snapshot.customSchemes.map((seed) => seed.initial);
  let revision = 1;
  let activationRevision = 0;
  let activatedLensId: string | null = null;
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const refreshedById = new Map<string, CustomCommunityScheme>();
  for (const seed of snapshot.customSchemes) {
    if (seed.refreshed) refreshedById.set(seed.initial.id, seed.refreshed);
  }

  const environment: EnvironmentDiagnostics = {
    cbmPath: 'static-snapshot',
    cbmAvailable: true,
    cbmVersion: 'snapshot',
    gitAvailable: true,
  };

  function resolveCommitSha(rawRevision: string): string | null {
    return resolveDemoCommitSha(snapshot, rawRevision);
  }

  function buildMapResponse(): WorkspaceGraphResponse {
    return {
      workspacePath: snapshot.workspacePath,
      graphId: 'standard',
      graphName: 'Standard',
      graphKind: 'map',
      status: 'ready',
      progress: null,
      error: null,
      isGitRepo: true,
      headCommit: snapshot.headCommit,
      indexedCommit: snapshot.headCommit,
      stale: false,
      lastIndexedAt: snapshot.graph.builtAt,
      durationMs: 0,
      environment,
      graph: snapshot.graph,
      diff: null,
    };
  }

  function buildDiffResponse(viewOptions?: GraphViewOptions): WorkspaceGraphResponse {
    const rawBase =
      typeof viewOptions?.diffBase === 'string' && viewOptions.diffBase.trim()
        ? viewOptions.diffBase.trim()
        : 'HEAD';
    const rawTarget =
      typeof viewOptions?.diffTarget === 'string' && viewOptions.diffTarget.trim()
        ? viewOptions.diffTarget.trim()
        : null;
    const rangeLabel = formatDemoRangeLabel(rawBase, rawTarget);

    const makeErrorResponse = (
      message: string,
      baseCommit: string | null = null,
      targetCommit: string | null = null,
    ): WorkspaceGraphResponse => ({
      workspacePath: snapshot.workspacePath,
      graphId: 'diff',
      graphName: 'Standard',
      graphKind: 'diff',
      status: 'ready',
      progress: null,
      error: null,
      isGitRepo: true,
      headCommit: snapshot.headCommit,
      indexedCommit: snapshot.headCommit,
      stale: false,
      lastIndexedAt: snapshot.graph.builtAt,
      durationMs: 0,
      environment,
      graph: null,
      diff: {
        status: 'error',
        mode: rawTarget === null ? 'worktree' : 'range',
        base: rawBase,
        target: rawTarget,
        rangeLabel,
        baseCommit,
        targetCommit,
        counts: emptyDiffCounts(),
        truncated: false,
        error: message,
      },
    });

    const baseCommit = resolveCommitSha(rawBase);
    if (!baseCommit) {
      return makeErrorResponse(`Revision "${rawBase}" is outside this demo snapshot.`);
    }

    let targetCommit: string | null = null;
    if (rawTarget !== null) {
      targetCommit = resolveCommitSha(rawTarget);
      if (!targetCommit) {
        return makeErrorResponse(
          `Revision "${rawTarget}" is outside this demo snapshot.`,
          baseCommit,
        );
      }
    }

    let payload: DemoDiffPayload | null = null;
    if (targetCommit === null) {
      if (baseCommit === snapshot.headCommit) {
        payload = snapshot.workingTreeDiff;
      } else {
        const baseToHead = snapshot.diffPairs[`${baseCommit}..${snapshot.headCommit}`];
        payload = baseToHead
          ? composeDiffPayloads(baseToHead, snapshot.workingTreeDiff)
          : null;
      }
    } else if (baseCommit === targetCommit) {
      payload = { entries: [], hunks: {} };
    } else {
      payload = snapshot.diffPairs[`${baseCommit}..${targetCommit}`] ?? null;
    }

    if (!payload) {
      return makeErrorResponse(
        `Comparison "${rangeLabel}" is not precomputed in this static demo.`,
        baseCommit,
        targetCommit,
      );
    }

    const overlaid = applyDiffOverlay(snapshot.graph, payload.entries, toHunkMap(payload.hunks));
    const diff: BreadboardDiffInfo = {
      status: 'ready',
      mode: targetCommit === null ? 'worktree' : 'range',
      base: rawBase,
      target: rawTarget,
      rangeLabel,
      baseCommit,
      targetCommit,
      counts: overlaid.counts,
      truncated: false,
      error: null,
    };

    return {
      workspacePath: snapshot.workspacePath,
      graphId: 'diff',
      graphName: 'Standard',
      graphKind: 'diff',
      status: 'ready',
      progress: null,
      error: null,
      isGitRepo: true,
      headCommit: snapshot.headCommit,
      indexedCommit: snapshot.headCommit,
      stale: false,
      lastIndexedAt: snapshot.graph.builtAt,
      durationMs: 0,
      environment,
      graph: overlaid.graph,
      diff,
    };
  }

  const rpc: BreadboardRpc = {
    async getWorkspaceState(_workspacePath, viewOptions) {
      return viewOptions?.graphKind === 'diff'
        ? buildDiffResponse(viewOptions)
        : buildMapResponse();
    },

    async refreshWorkspace(_workspacePath, viewOptions) {
      return viewOptions?.graphKind === 'diff'
        ? buildDiffResponse(viewOptions)
        : buildMapResponse();
    },

    async checkEnvironment() {
      return environment;
    },

    async getGitLog(_workspacePath, logOptions): Promise<WorkspaceGitLogResponse> {
      const limit = logOptions?.limit;
      const commits =
        typeof limit === 'number' && limit > 0
          ? snapshot.commits.slice(0, limit)
          : snapshot.commits;
      return {
        workspacePath: snapshot.workspacePath,
        isGitRepo: true,
        headCommit: snapshot.headCommit,
        commits,
        truncated: false,
        error: null,
      };
    },

    async getGitRecency(): Promise<WorkspaceGitRecencyResponse> {
      return snapshot.gitRecency;
    },

    async getUiState(_workspacePath, graphId): Promise<GraphUiStateResponse> {
      return {
        graphId,
        state: uiStates[graphId] ?? emptyGraphUiState(),
      };
    },

    async saveUiState(_workspacePath, graphId, nextState): Promise<GraphUiStateResponse> {
      const normalized = normalizeGraphUiState(nextState);
      uiStates = { ...uiStates, [graphId]: normalized };
      writeStoredStates(storage, storageKey, uiStates);
      return {
        graphId,
        state: normalized,
      };
    },

    async getCommunitySchemes(_workspacePath, syncOptions): Promise<WorkspaceCommunitySchemesResponse> {
      if (syncOptions?.sinceRevision !== undefined && syncOptions.sinceRevision === revision) {
        return {
          workspacePath: snapshot.workspacePath,
          changed: false,
          revision,
          activationRevision,
          activatedLensId,
        };
      }
      return {
        workspacePath: snapshot.workspacePath,
        changed: true,
        revision,
        activationRevision,
        activatedLensId,
        schemes: [...schemes],
      };
    },

    async deleteCommunityScheme(_workspacePath, schemeId): Promise<DeleteCommunitySchemeResponse> {
      const before = schemes.length;
      schemes = schemes.filter((entry) => entry.id !== schemeId);
      const deleted = schemes.length !== before;
      if (deleted) revision += 1;
      return {
        workspacePath: snapshot.workspacePath,
        deleted,
        revision,
        activationRevision,
        activatedLensId,
        schemes: [...schemes],
      };
    },
  };

  async function sendPrompt(text: string): Promise<BreadboardPromptResult> {
    const match = REFRESH_ID_RE.exec(text);
    const schemeId = match?.[1];
    if (!schemeId) {
      return { sent: false, error: 'Prompt sending is simulated only for custom scheme refreshes.' };
    }
    const existingIdx = schemes.findIndex((entry) => entry.id === schemeId);
    if (existingIdx < 0) {
      return { sent: false, error: `Unknown custom scheme "${schemeId}".` };
    }

    const updatedScheme =
      refreshedById.get(schemeId) ?? {
        ...schemes[existingIdx]!,
        sourceCommit: snapshot.headCommit,
        sourceIndexedAt: snapshot.graph.builtAt,
        updatedAt: new Date().toISOString(),
      };

    const applyUpdate = () => {
      const idx = schemes.findIndex((entry) => entry.id === schemeId);
      if (idx < 0) return;
      schemes = schemes.map((entry, i) => (i === idx ? updatedScheme : entry));
      revision += 1;
      activationRevision += 1;
      activatedLensId = customLensId(schemeId);
    };

    if (refreshDelayMs <= 0) {
      applyUpdate();
    } else {
      const timer = setTimeout(() => {
        timers.delete(timer);
        applyUpdate();
      }, refreshDelayMs);
      timers.add(timer);
    }

    return { sent: true };
  }

  function openFileUrl(filePath: string, line?: number): string {
    const encodedPath = filePath
      .split('/')
      .filter(Boolean)
      .map((segment) => encodeURIComponent(segment))
      .join('/');
    const base = `${snapshot.repoUrl.replace(/\/+$/, '')}/blob/${snapshot.headCommit}/${encodedPath}`;
    return typeof line === 'number' && Number.isInteger(line) && line >= 1 ? `${base}#L${line}` : base;
  }

  function resetAll(): void {
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    uiStates = {};
    schemes = snapshot.customSchemes.map((seed) => seed.initial);
    revision += 1;
    activationRevision = 0;
    activatedLensId = null;
    if (storage) {
      try {
        storage.removeItem(storageKey);
      } catch {
        // ignore storage errors
      }
    }
  }

  function dispose(): void {
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
  }

  return {
    rpc,
    sendPrompt,
    openFileUrl,
    resetAll,
    dispose,
  };
}
