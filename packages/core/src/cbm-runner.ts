import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, watch, type FSWatcher } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import {
  emptyDiffCounts,
  type BreadboardDiffCounts,
  type BreadboardDiffInfo,
  type EnvironmentDiagnostics,
  type GraphKind,
  type ProjectedGraph,
  type WorkspaceGraphResponse,
  type WorkspaceIndexStatus,
} from './types.js';
import { applyDiffOverlay } from './diff-overlay.js';
import {
  computeGitDiff,
  computeGitDiffHunks,
  diffRangeLabel,
  normalizeDiffRequest,
  type GitDiffEntry,
} from './git-diff.js';
import { isCodeFilePath, loadCbmSnapshot, type CbmFileHash } from './projection.js';
import {
  canonicalWorkspacePath,
  ensureWorkspaceStorageDirs,
  readWorkspaceMeta,
  resolveWorkspaceStorage,
  writeWorkspaceMeta,
  type DataRootInput,
  type WorkspaceStoragePaths,
} from './storage.js';

const execFileAsync = promisify(execFile);

export const CBM_INSTALL_COMMAND =
  'curl -fsSL https://raw.githubusercontent.com/DeusData/codebase-memory-mcp/main/install.sh | bash -s -- --skip-config';

interface GitInfo {
  readonly isGitRepo: boolean;
  readonly gitDir: string | null;
  readonly headCommit: string | null;
}

interface WorkspaceRuntime {
  readonly paths: WorkspaceStoragePaths;
  status: WorkspaceIndexStatus;
  progress: string | null;
  error: string | null;
  lastIndexedAt: string | null;
  indexedCommit: string | null;
  durationMs: number | null;
  graph: ProjectedGraph | null;
  indexedFileHashes: ReadonlyMap<string, CbmFileHash>;
  lastWorktreeDriftKey: string | null;
  previouslyDirtyPaths: ReadonlySet<string>;
  hydrated: boolean;
  hydrateRun: Promise<void> | null;
  activeRun: Promise<void> | null;
  activeChild: ChildProcess | null;
  watchers: FSWatcher[];
  watchedRefPath: string | null;
  debounceTimer: ReturnType<typeof setTimeout> | null;
}

export interface WorkspaceViewOptions {
  readonly autoIndex?: boolean;
  readonly wait?: boolean;
  readonly graphKind?: GraphKind;
  readonly diffBase?: string;
  readonly diffTarget?: string | null;
}

interface GraphView {
  readonly graphKind: GraphKind;
  readonly graphId: string;
  readonly graphName: string;
  readonly graph: ProjectedGraph | null;
  readonly diff: BreadboardDiffInfo | null;
}

interface CbmCliEnvelope {
  readonly isError?: boolean;
  readonly content?: ReadonlyArray<{ readonly type?: string; readonly text?: string }>;
  readonly structuredContent?: {
    readonly status?: string;
    readonly error?: string;
    readonly nodes?: number;
    readonly edges?: number;
  };
}

async function execText(cmd: string, args: string[], timeoutMs = 8000): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(cmd, args, {
      timeout: timeoutMs,
      encoding: 'utf-8',
      maxBuffer: 4 * 1024 * 1024,
    });
    return stdout.trim();
  } catch {
    return null;
  }
}

async function probeCbmBinary(binPath: string): Promise<{ ok: boolean; version: string | null }> {
  const out = await execText(binPath, ['--version'], 5000);
  if (out === null) return { ok: false, version: null };
  const firstLine = out.split(/\r?\n/, 1)[0]?.trim() ?? '';
  const cleaned = firstLine.replace(/^codebase-memory-mcp\s+/i, '').trim();
  return { ok: true, version: cleaned || 'installed' };
}

async function detectEnvironment(): Promise<EnvironmentDiagnostics> {
  const gitCheck = await execText('git', ['--version'], 4000);
  const gitAvailable = gitCheck !== null;

  const candidates: string[] = [];
  const explicit = process.env.CBM_BIN?.trim();
  if (explicit) {
    candidates.push(explicit);
  } else {
    const whichBin = await execText('which', ['codebase-memory-mcp'], 4000);
    if (whichBin) candidates.push(whichBin);

    // Common install paths in case a GUI/service-launched host omits ~/.local/bin from PATH.
    candidates.push(
      join(homedir(), '.local', 'bin', 'codebase-memory-mcp'),
      '/usr/local/bin/codebase-memory-mcp',
      '/opt/homebrew/bin/codebase-memory-mcp',
    );
  }

  const tried = new Set<string>();
  for (const candidate of candidates) {
    if (!candidate || tried.has(candidate)) continue;
    tried.add(candidate);
    if (isAbsolute(candidate) && !existsSync(candidate)) continue;
    const probe = await probeCbmBinary(candidate);
    if (probe.ok) {
      return {
        cbmPath: candidate,
        cbmAvailable: true,
        cbmVersion: probe.version,
        gitAvailable,
      };
    }
  }

  return {
    cbmPath: null,
    cbmAvailable: false,
    cbmVersion: null,
    gitAvailable,
    error: `codebase-memory-mcp binary not found. Install it with: ${CBM_INSTALL_COMMAND}`,
  };
}

async function inspectGitRepo(workspacePath: string): Promise<GitInfo> {
  const top = await execText('git', ['-C', workspacePath, 'rev-parse', '--show-toplevel'], 4000);
  if (!top) {
    return { isGitRepo: false, gitDir: null, headCommit: null };
  }
  const rawGitDir = await execText('git', ['-C', workspacePath, 'rev-parse', '--git-dir'], 4000);
  const gitDir = rawGitDir
    ? isAbsolute(rawGitDir)
      ? rawGitDir
      : resolve(workspacePath, rawGitDir)
    : null;
  const headCommit = await execText('git', ['-C', workspacePath, 'rev-parse', 'HEAD'], 4000);
  return {
    isGitRepo: true,
    gitDir,
    headCommit: headCommit || null,
  };
}

function countsFromEntries(entries: readonly GitDiffEntry[]): BreadboardDiffCounts {
  let added = 0;
  let modified = 0;
  let deleted = 0;
  for (const entry of entries) {
    if (entry.status === 'added') added += 1;
    else if (entry.status === 'modified') modified += 1;
    else if (entry.status === 'deleted') deleted += 1;
  }
  return { added, modified, deleted, unchanged: 0 };
}

function parseCbmEnvelope(stdout: string): CbmCliEnvelope | null {
  const trimmed = stdout.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as CbmCliEnvelope;
  } catch {
    // Fallback: scan lines from the end in case stdout carried diagnostic lines before the JSON envelope.
    const lines = trimmed.split(/\r?\n/).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      try {
        return JSON.parse(lines[i]!) as CbmCliEnvelope;
      } catch {
        // continue scanning
      }
    }
    return null;
  }
}

function extractEnvelopeError(envelope: CbmCliEnvelope | null): string | null {
  if (!envelope) return null;
  if (typeof envelope.structuredContent?.error === 'string' && envelope.structuredContent.error.trim()) {
    return envelope.structuredContent.error.trim();
  }
  if (envelope.isError && Array.isArray(envelope.content)) {
    const text = envelope.content
      .map((item) => (typeof item?.text === 'string' ? item.text.trim() : ''))
      .filter(Boolean)
      .join('\n');
    if (text) return text;
  }
  return null;
}

const MAX_HASH_CHECK_BYTES = 4 * 1024 * 1024;

/**
 * Fingerprint changed code files in the working tree that drifted from CBM's
 * recorded `file_hashes`. Returns null when the cached index already matches
 * the working tree's changed files, avoiding unnecessary re-indexing.
 */
function detectWorktreeDriftKey(
  workspacePath: string,
  entries: readonly GitDiffEntry[],
  indexedFileHashes: ReadonlyMap<string, CbmFileHash>,
  previouslyDirtyPaths: ReadonlySet<string>,
): string | null {
  const drifted: string[] = [];
  const seen = new Set<string>();

  const checkPath = (path: string, status: GitDiffEntry['status'] | 'reverted'): void => {
    if (seen.has(path)) return;
    seen.add(path);

    const recorded = indexedFileHashes.get(path);
    if (!recorded && (status === 'reverted' || !isCodeFilePath(path))) return;

    if (status === 'deleted') {
      if (recorded) drifted.push(`D:${path}`);
      return;
    }

    const absolute = resolve(workspacePath, path);
    const rel = relative(workspacePath, absolute);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) return;

    let stat;
    try {
      stat = statSync(absolute);
    } catch {
      if (recorded) drifted.push(`D:${path}`);
      return;
    }
    if (!stat.isFile()) return;

    if (!recorded) {
      drifted.push(`A:${path}:${stat.size}:${Math.trunc(stat.mtimeMs)}`);
      return;
    }

    if (recorded.size >= 0 && stat.size !== recorded.size) {
      drifted.push(`M:${path}:${stat.size}:${Math.trunc(stat.mtimeMs)}`);
      return;
    }

    if (stat.size <= MAX_HASH_CHECK_BYTES) {
      try {
        const digest = createHash('sha256').update(readFileSync(absolute)).digest('hex');
        if (digest !== recorded.sha256) {
          drifted.push(`M:${path}:${digest}`);
        }
      } catch {
        // Ignore transient read failures while the user is saving a file.
      }
    }
  };

  for (const entry of entries) {
    checkPath(entry.path, entry.status);
  }
  for (const path of previouslyDirtyPaths) {
    checkPath(path, 'reverted');
  }

  return drifted.length > 0 ? drifted.join('\n') : null;
}

function cleanProgressLine(rawLine: string): string | null {
  const line = rawLine.trim();
  if (!line) return null;
  if (/^(?:hint|warning):/i.test(line)) return null;
  return line;
}

export interface BreadboardEngineOptions {
  /**
   * Isolated data root directory owned by the calling host harness (used for
   * CBM SQLite caches, ui-state.json, and communities.json).
   */
  readonly dataRoot: DataRootInput;
  /** Optional environment detector override (useful for deterministic tests). */
  readonly detectEnvironment?: () => Promise<EnvironmentDiagnostics>;
}

export class BreadboardEngine {
  private readonly workspaces = new Map<string, WorkspaceRuntime>();
  private readonly dataRoot: DataRootInput;
  private readonly detectEnv: () => Promise<EnvironmentDiagnostics>;
  private envCache: EnvironmentDiagnostics | null = null;
  private envProbe: Promise<EnvironmentDiagnostics> | null = null;
  private disposed = false;

  constructor(options: BreadboardEngineOptions) {
    this.dataRoot = options.dataRoot;
    this.detectEnv = options.detectEnvironment ?? detectEnvironment;
  }

  async checkEnvironment(force = false): Promise<EnvironmentDiagnostics> {
    if (!force && this.envCache) return this.envCache;
    if (!force && this.envProbe) return this.envProbe;
    this.envProbe = this.detectEnv()
      .then((res) => {
        this.envCache = res;
        return res;
      })
      .finally(() => {
        this.envProbe = null;
      });
    return this.envProbe;
  }

  private getOrCreateRuntime(workspacePath: string): WorkspaceRuntime {
    const canonical = canonicalWorkspacePath(workspacePath);
    const paths = resolveWorkspaceStorage(canonical, this.dataRoot);
    const runtimeKey = `${paths.rootDir}\0${canonical}`;
    let rt = this.workspaces.get(runtimeKey);
    if (!rt) {
      rt = {
        paths,
        status: 'idle',
        progress: null,
        error: null,
        lastIndexedAt: null,
        indexedCommit: null,
        durationMs: null,
        graph: null,
        indexedFileHashes: new Map(),
        lastWorktreeDriftKey: null,
        previouslyDirtyPaths: new Set(),
        hydrated: false,
        hydrateRun: null,
        activeRun: null,
        activeChild: null,
        watchers: [],
        watchedRefPath: null,
        debounceTimer: null,
      };
      this.workspaces.set(runtimeKey, rt);
    }
    return rt;
  }

  private ensureHydrated(rt: WorkspaceRuntime): Promise<void> {
    if (rt.hydrated) return Promise.resolve();
    if (rt.hydrateRun) return rt.hydrateRun;

    rt.hydrateRun = (async () => {
      const meta = readWorkspaceMeta(rt.paths);
      if (meta) {
        rt.lastIndexedAt = meta.lastIndexedAt;
        rt.indexedCommit = meta.indexedCommit;
        rt.durationMs = meta.durationMs;
        if (meta.empty) {
          rt.status = 'empty';
          rt.graph = null;
          rt.hydrated = true;
          return;
        }
      }

      if (existsSync(rt.paths.cbmDbPath)) {
        try {
          const stat = statSync(rt.paths.cbmDbPath);
          const builtAt = meta?.lastIndexedAt ?? stat.mtime.toISOString();
          const snapshot = await loadCbmSnapshot(
            rt.paths.cbmDbPath,
            rt.paths.cbmProjectName,
            builtAt,
            rt.paths.workspacePath,
            meta?.indexedCommit ?? null,
          );
          rt.graph = snapshot.graph;
          rt.indexedFileHashes = snapshot.fileHashes;
          rt.indexedCommit = snapshot.graph.builtAtCommit ?? meta?.indexedCommit ?? null;
          rt.lastIndexedAt = builtAt;
          rt.status = snapshot.graph.stats.fileCount > 0 ? 'ready' : 'empty';
        } catch {
          // Corrupt or outdated cache; will rebuild cleanly on demand
          rt.graph = null;
          rt.indexedFileHashes = new Map();
          rt.status = 'idle';
        }
      }

      rt.hydrated = true;
    })().finally(() => {
      rt.hydrateRun = null;
    });

    return rt.hydrateRun;
  }

  private ensureGitWatcher(rt: WorkspaceRuntime, gitDir: string | null): void {
    if (this.disposed || !gitDir) return;
    const headFile = join(gitDir, 'HEAD');
    if (!existsSync(headFile)) return;

    let refFile: string | null = null;
    try {
      const headContent = readFileSync(headFile, 'utf-8').trim();
      if (headContent.startsWith('ref:')) {
        const relRef = headContent.slice(4).trim();
        const candidate = join(gitDir, relRef);
        if (existsSync(candidate)) refFile = candidate;
      }
    } catch {
      // ignore
    }

    if (rt.watchers.length > 0 && rt.watchedRefPath === refFile) {
      return;
    }

    this.clearWatchers(rt);
    rt.watchedRefPath = refFile;

    const scheduleReindex = () => {
      if (this.disposed) return;
      if (rt.debounceTimer) clearTimeout(rt.debounceTimer);
      rt.debounceTimer = setTimeout(() => {
        rt.debounceTimer = null;
        void this.maybeAutoRefreshAfterGitChange(rt);
      }, 800);
    };

    const targets = [headFile];
    if (refFile) targets.push(refFile);
    const packedRefs = join(gitDir, 'packed-refs');
    if (existsSync(packedRefs)) targets.push(packedRefs);

    for (const target of targets) {
      try {
        const watcher = watch(target, { persistent: false }, scheduleReindex);
        watcher.on('error', () => {
          // Non-fatal watch error on atomic git rewrites
        });
        rt.watchers.push(watcher);
      } catch {
        // ignore if file disappears mid-checkout
      }
    }
  }

  private clearWatchers(rt: WorkspaceRuntime): void {
    if (rt.debounceTimer) {
      clearTimeout(rt.debounceTimer);
      rt.debounceTimer = null;
    }
    for (const w of rt.watchers) {
      try {
        w.close();
      } catch {
        // ignore
      }
    }
    rt.watchers = [];
    rt.watchedRefPath = null;
  }

  private async maybeAutoRefreshAfterGitChange(rt: WorkspaceRuntime): Promise<void> {
    if (this.disposed) return;
    const git = await inspectGitRepo(rt.paths.workspacePath);
    this.ensureGitWatcher(rt, git.gitDir);
    if (git.headCommit && git.headCommit !== rt.indexedCommit && !rt.activeRun) {
      void this.triggerIndex(rt, git);
    }
  }

  private triggerIndex(
    rt: WorkspaceRuntime,
    git: GitInfo,
    precheckedEnv?: EnvironmentDiagnostics,
  ): Promise<void> {
    if (rt.activeRun) return rt.activeRun;

    if (precheckedEnv) {
      if (!precheckedEnv.cbmAvailable || !precheckedEnv.cbmPath) {
        rt.status = 'missing_cbm';
        rt.progress = null;
        rt.error = precheckedEnv.error ?? 'codebase-memory-mcp binary not found.';
        return Promise.resolve();
      }
      // Flip status synchronously so non-waiting callers immediately report
      // `indexing` and start polling for completion.
      rt.status = 'indexing';
      rt.progress = 'Starting CBM code graph indexing...';
      rt.error = null;
    }

    rt.activeRun = (async () => {
      const env = precheckedEnv ?? (await this.checkEnvironment());
      if (!env.cbmAvailable || !env.cbmPath) {
        rt.status = 'missing_cbm';
        rt.progress = null;
        rt.error = env.error ?? 'codebase-memory-mcp binary not found.';
        return;
      }

      rt.status = 'indexing';
      rt.progress = 'Starting CBM code graph indexing...';
      rt.error = null;

      ensureWorkspaceStorageDirs(rt.paths);

      const cliArgs = [
        'cli',
        '--progress',
        '--json',
        'index_repository',
        '--repo-path',
        rt.paths.workspacePath,
        '--name',
        rt.paths.cbmProjectName,
      ];

      const startedAt = Date.now();
      const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolveRun) => {
        const child = spawn(env.cbmPath!, cliArgs, {
          cwd: rt.paths.workspacePath,
          env: {
            ...process.env,
            CBM_CACHE_DIR: rt.paths.cbmCacheDir,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        rt.activeChild = child;

        let stdout = '';
        let stderr = '';
        let stderrBuf = '';

        child.stdout.setEncoding('utf-8');
        child.stderr.setEncoding('utf-8');

        child.stdout.on('data', (chunk: string) => {
          stdout += chunk;
        });

        child.stderr.on('data', (chunk: string) => {
          stderr += chunk;
          stderrBuf += chunk;
          const lines = stderrBuf.split(/\r?\n/);
          stderrBuf = lines.pop() ?? '';
          for (const rawLine of lines) {
            const msg = cleanProgressLine(rawLine);
            if (msg) rt.progress = msg;
          }
        });

        child.on('error', (err) => {
          resolveRun({ code: 1, stdout, stderr: `${stderr}\n${err.message}` });
        });

        child.on('close', (code) => {
          if (rt.activeChild === child) rt.activeChild = null;
          resolveRun({ code, stdout, stderr });
        });
      });

      if (this.disposed) return;

      const durationMs = Date.now() - startedAt;
      const envelope = parseCbmEnvelope(result.stdout);
      const envelopeErr = extractEnvelopeError(envelope);

      if (result.code !== 0 || envelope?.isError || envelopeErr) {
        const cleanErr =
          envelopeErr ||
          result.stderr
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line && !/^(?:hint|warning):/i.test(line))
            .join('\n')
            .trim() ||
          `codebase-memory-mcp exited with code ${String(result.code)}`;
        rt.status = 'error';
        rt.progress = null;
        rt.error = cleanErr;
        return;
      }

      const nowIso = new Date().toISOString();
      rt.lastIndexedAt = nowIso;
      rt.durationMs = durationMs;
      rt.progress = null;
      rt.error = null;

      if (!existsSync(rt.paths.cbmDbPath)) {
        rt.indexedCommit = git.headCommit;
        rt.graph = null;
        rt.indexedFileHashes = new Map();
        rt.status = 'empty';
        writeWorkspaceMeta(rt.paths, {
          workspacePath: rt.paths.workspacePath,
          lastIndexedAt: nowIso,
          indexedCommit: git.headCommit,
          durationMs,
          empty: true,
          detectedCodeFiles: 0,
        });
        return;
      }

      try {
        const snapshot = await loadCbmSnapshot(
          rt.paths.cbmDbPath,
          rt.paths.cbmProjectName,
          nowIso,
          rt.paths.workspacePath,
          git.headCommit,
        );
        const projected = snapshot.graph;
        const isEmpty = projected.stats.fileCount === 0;
        const indexedCommit = projected.builtAtCommit ?? git.headCommit;

        rt.indexedCommit = indexedCommit;
        rt.graph = isEmpty ? null : projected;
        rt.indexedFileHashes = snapshot.fileHashes;
        rt.status = isEmpty ? 'empty' : 'ready';

        writeWorkspaceMeta(rt.paths, {
          workspacePath: rt.paths.workspacePath,
          lastIndexedAt: nowIso,
          indexedCommit,
          durationMs,
          empty: isEmpty,
          detectedCodeFiles: projected.stats.fileCount,
        });
      } catch (err) {
        rt.graph = null;
        rt.indexedFileHashes = new Map();
        rt.status = 'error';
        rt.error = err instanceof Error ? err.message : String(err);
      }
    })().finally(() => {
      rt.activeRun = null;
    });

    return rt.activeRun;
  }

  async getWorkspaceState(
    workspacePath: string,
    options: WorkspaceViewOptions = {},
  ): Promise<WorkspaceGraphResponse> {
    const rt = this.getOrCreateRuntime(workspacePath);
    const [, env, git] = await Promise.all([
      this.ensureHydrated(rt),
      this.checkEnvironment(),
      inspectGitRepo(rt.paths.workspacePath),
    ]);

    this.ensureGitWatcher(rt, git.gitDir);

    const isStaleCommit = Boolean(git.headCommit && rt.indexedCommit && git.headCommit !== rt.indexedCommit);
    const needsInitialIndex = rt.status === 'idle';
    const shouldAutoIndex = options.autoIndex !== false && env.cbmAvailable && (needsInitialIndex || isStaleCommit);

    if (!env.cbmAvailable && rt.status !== 'ready') {
      rt.status = 'missing_cbm';
      rt.error = env.error ?? 'codebase-memory-mcp binary not found.';
    } else if (shouldAutoIndex && !rt.activeRun) {
      const run = this.triggerIndex(rt, git, env);
      if (options.wait) {
        await run;
      }
    } else if (options.wait && rt.activeRun) {
      await rt.activeRun;
    }

    const view = await this.buildView(rt, env, git, options);
    return this.snapshot(rt, env, git, view);
  }

  async refreshWorkspace(
    workspacePath: string,
    options: WorkspaceViewOptions = {},
  ): Promise<WorkspaceGraphResponse> {
    const rt = this.getOrCreateRuntime(workspacePath);
    const [, env, git] = await Promise.all([
      this.ensureHydrated(rt),
      this.checkEnvironment(true),
      inspectGitRepo(rt.paths.workspacePath),
    ]);
    this.ensureGitWatcher(rt, git.gitDir);
    rt.lastWorktreeDriftKey = null;

    const run = this.triggerIndex(rt, git, env);
    if (options.wait) {
      await run;
    }
    const view = await this.buildView(rt, env, git, options);
    return this.snapshot(rt, env, git, view);
  }

  /**
   * Resolve the requested graph view.
   *
   * Map is the cached CBM projection. Diff recomputes the Git comparison on
   * every request and layers it over that same projection, so a refreshed
   * index or a new range is reflected without any extra cache invalidation.
   */
  private async buildView(
    rt: WorkspaceRuntime,
    env: EnvironmentDiagnostics,
    git: GitInfo,
    options: WorkspaceViewOptions,
  ): Promise<GraphView> {
    if (options.graphKind !== 'diff') {
      return {
        graphKind: 'map',
        graphId: 'standard',
        graphName: 'Standard',
        graph: rt.graph,
        diff: null,
      };
    }

    const rawBase =
      typeof options.diffBase === 'string' && options.diffBase.trim()
        ? options.diffBase.trim()
        : 'HEAD';
    const rawTarget =
      typeof options.diffTarget === 'string' && options.diffTarget.trim()
        ? options.diffTarget.trim()
        : null;
    const rangeLabel = diffRangeLabel(rawBase, rawTarget);

    const emptyInfo = (
      status: BreadboardDiffInfo['status'],
      error: string | null,
    ): BreadboardDiffInfo => ({
      status,
      mode: rawTarget ? 'range' : 'worktree',
      base: rawBase,
      target: rawTarget,
      rangeLabel,
      baseCommit: null,
      targetCommit: null,
      counts: emptyDiffCounts(),
      truncated: false,
      error,
    });

    if (!git.isGitRepo) {
      return {
        graphKind: 'diff',
        graphId: 'diff',
        graphName: 'Standard',
        graph: null,
        diff: emptyInfo(
          'unavailable',
          env.gitAvailable
            ? 'Diff graphs require a Git repository.'
            : 'Git is not installed or available on PATH.',
        ),
      };
    }

    const normalized = normalizeDiffRequest(options.diffBase, options.diffTarget);
    if ('error' in normalized) {
      return {
        graphKind: 'diff',
        graphId: 'diff',
        graphName: 'Standard',
        graph: null,
        diff: emptyInfo('error', normalized.error),
      };
    }

    const request = normalized.request;
    const result = await computeGitDiff(rt.paths.workspacePath, request);
    const baseInfo = {
      mode: request.target === null ? ('worktree' as const) : ('range' as const),
      base: request.base,
      target: request.target,
      rangeLabel: diffRangeLabel(request.base, request.target),
      baseCommit: result.baseCommit,
      targetCommit: result.targetCommit,
      truncated: result.truncated,
    };

    if (result.status === 'error') {
      return {
        graphKind: 'diff',
        graphId: 'diff',
        graphName: 'Standard',
        graph: null,
        diff: {
          ...baseInfo,
          status: 'error',
          counts: emptyDiffCounts(),
          error: result.error ?? 'Git could not compute this comparison.',
        },
      };
    }

    if (request.target === null) {
      const hasHashBaseline = rt.graph === null || rt.indexedFileHashes.size > 0;
      const driftKey = hasHashBaseline
        ? detectWorktreeDriftKey(
            rt.paths.workspacePath,
            result.entries,
            rt.indexedFileHashes,
            rt.previouslyDirtyPaths,
          )
        : null;
      if (driftKey === null) {
        rt.lastWorktreeDriftKey = null;
        rt.previouslyDirtyPaths = new Set(result.entries.map((entry) => entry.path));
      } else if (
        options.autoIndex !== false &&
        env.cbmAvailable &&
        !rt.activeRun &&
        (rt.status === 'ready' || rt.status === 'empty') &&
        driftKey !== rt.lastWorktreeDriftKey
      ) {
        rt.lastWorktreeDriftKey = driftKey;
        const nextDirty = new Set(rt.previouslyDirtyPaths);
        for (const entry of result.entries) nextDirty.add(entry.path);
        rt.previouslyDirtyPaths = nextDirty;
        const run = this.triggerIndex(rt, git, env);
        if (options.wait) {
          await run;
        }
      }
    }

    if (!rt.graph) {
      return {
        graphKind: 'diff',
        graphId: 'diff',
        graphName: 'Standard',
        graph: null,
        diff: {
          ...baseInfo,
          status: 'ready',
          counts: countsFromEntries(result.entries),
          error: null,
        },
      };
    }

    const modifiedPaths = new Set<string>();
    for (const entry of result.entries) {
      if (entry.status === 'modified') modifiedPaths.add(entry.path);
    }
    const hunkTargetPaths: string[] = [];
    if (result.baseCommit && modifiedPaths.size > 0) {
      for (const rail of rt.graph.rails) {
        for (const section of rail.sections) {
          for (const pin of section.pins) {
            if (pin.symbols.length > 0 && modifiedPaths.has(pin.filePath)) {
              hunkTargetPaths.push(pin.filePath);
            }
          }
        }
      }
    }
    const hunksByPath =
      result.baseCommit && hunkTargetPaths.length > 0
        ? await computeGitDiffHunks(
            rt.paths.workspacePath,
            result.baseCommit,
            result.targetCommit,
            hunkTargetPaths,
          )
        : undefined;

    const overlay = applyDiffOverlay(rt.graph, result.entries, hunksByPath);
    return {
      graphKind: 'diff',
      graphId: 'diff',
      graphName: 'Standard',
      graph: overlay.graph,
      diff: {
        ...baseInfo,
        status: 'ready',
        counts: overlay.counts,
        error: null,
      },
    };
  }

  private snapshot(
    rt: WorkspaceRuntime,
    env: EnvironmentDiagnostics,
    git: GitInfo,
    view: GraphView,
  ): WorkspaceGraphResponse {
    const stale = Boolean(git.headCommit && rt.indexedCommit && git.headCommit !== rt.indexedCommit);
    return {
      workspacePath: rt.paths.workspacePath,
      graphId: view.graphId,
      graphName: view.graphName,
      graphKind: view.graphKind,
      status: rt.status,
      progress: rt.progress,
      error: rt.error,
      isGitRepo: git.isGitRepo,
      headCommit: git.headCommit,
      indexedCommit: rt.indexedCommit,
      stale,
      lastIndexedAt: rt.lastIndexedAt,
      durationMs: rt.durationMs,
      environment: env,
      graph: view.graph,
      diff: view.diff,
    };
  }

  dispose(): void {
    this.disposed = true;
    for (const rt of this.workspaces.values()) {
      this.clearWatchers(rt);
      if (rt.activeChild) {
        try {
          rt.activeChild.kill('SIGTERM');
        } catch {
          // ignore
        }
        rt.activeChild = null;
      }
    }
    this.workspaces.clear();
  }
}
