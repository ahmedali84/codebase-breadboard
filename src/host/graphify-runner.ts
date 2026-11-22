import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, statSync, watch, type FSWatcher } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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
} from '../shared/types.js';
import { applyDiffOverlay } from './diff-overlay.js';
import {
  computeGitDiff,
  diffRangeLabel,
  normalizeDiffRequest,
  type GitDiffEntry,
} from './git-diff.js';
import { loadAndProjectGraph } from './projection.js';
import {
  canonicalWorkspacePath,
  ensureWorkspaceStorageDirs,
  readWorkspaceMeta,
  resolveWorkspaceStorage,
  writeWorkspaceMeta,
  type WorkspaceStoragePaths,
} from './storage.js';

const execFileAsync = promisify(execFile);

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

interface IndexerStdoutResult {
  readonly ok: boolean;
  readonly empty?: boolean;
  readonly missing_graphify?: boolean;
  readonly error?: string;
  readonly detectedCodeFiles?: number;
  readonly nodeCount?: number;
  readonly edgeCount?: number;
  readonly communityCount?: number;
  readonly durationMs?: number;
}

function resolveIndexerScriptPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, '../scripts/graphify_index.py'),
    resolve(here, '../../scripts/graphify_index.py'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0]!;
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

async function probePythonGraphify(pythonPath: string): Promise<{ ok: boolean; version: string | null }> {
  const out = await execText(
    pythonPath,
    [
      '-c',
      'import graphify, importlib.metadata as m\ntry:\n v = m.version("graphifyy")\nexcept Exception:\n v = getattr(graphify, "__version__", "installed")\nprint(v)',
    ],
    10000,
  );
  if (out === null) return { ok: false, version: null };
  return { ok: true, version: out || 'installed' };
}

async function detectEnvironment(): Promise<EnvironmentDiagnostics> {
  const gitCheck = await execText('git', ['--version'], 4000);
  const gitAvailable = gitCheck !== null;

  const candidates: string[] = [];

  // 1. Check `graphify` CLI binary shebang (covers uv tool, pipx, venv installs)
  const graphifyBin = await execText('which', ['graphify'], 4000);
  if (graphifyBin && existsSync(graphifyBin)) {
    try {
      const firstLine = readFileSync(graphifyBin, 'utf-8').split(/\r?\n/, 1)[0] ?? '';
      if (firstLine.startsWith('#!')) {
        const shebang = firstLine.slice(2).trim();
        const parts = shebang.split(/\s+/);
        if (parts[0] === '/usr/bin/env' && parts[1]) {
          candidates.push(parts[1]);
        } else if (parts[0]) {
          candidates.push(parts[0]);
        }
      }
    } catch {
      // ignore unreadable binary
    }
  }

  // 2. Ask `uv` if installed
  const uvPy = await execText(
    'uv',
    ['tool', 'run', '--from', 'graphifyy', 'python', '-c', 'import sys; print(sys.executable)'],
    10000,
  );
  if (uvPy) candidates.push(uvPy);

  // 3. Fallbacks
  candidates.push('python3', 'python');

  const tried = new Set<string>();
  for (const candidate of candidates) {
    if (!candidate || tried.has(candidate)) continue;
    tried.add(candidate);
    const probe = await probePythonGraphify(candidate);
    if (probe.ok) {
      return {
        pythonPath: candidate,
        graphifyAvailable: true,
        graphifyVersion: probe.version,
        gitAvailable,
      };
    }
  }

  return {
    pythonPath: null,
    graphifyAvailable: false,
    graphifyVersion: null,
    gitAvailable,
    error: 'Graphify Python package not found. Install it with: uv tool install graphifyy',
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

function findIgnoreFile(workspacePath: string): string | null {
  for (const name of ['.breadboardignore', '.ignore']) {
    const candidate = join(workspacePath, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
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

export class BreadboardEngine {
  private readonly workspaces = new Map<string, WorkspaceRuntime>();
  private envCache: EnvironmentDiagnostics | null = null;
  private envProbe: Promise<EnvironmentDiagnostics> | null = null;
  private disposed = false;

  async checkEnvironment(force = false): Promise<EnvironmentDiagnostics> {
    if (!force && this.envCache) return this.envCache;
    if (!force && this.envProbe) return this.envProbe;
    this.envProbe = detectEnvironment()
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
    let rt = this.workspaces.get(canonical);
    if (!rt) {
      const paths = resolveWorkspaceStorage(canonical);
      rt = {
        paths,
        status: 'idle',
        progress: null,
        error: null,
        lastIndexedAt: null,
        indexedCommit: null,
        durationMs: null,
        graph: null,
        activeRun: null,
        activeChild: null,
        watchers: [],
        watchedRefPath: null,
        debounceTimer: null,
      };
      this.hydrateFromDisk(rt);
      this.workspaces.set(canonical, rt);
    }
    return rt;
  }

  private hydrateFromDisk(rt: WorkspaceRuntime): void {
    const meta = readWorkspaceMeta(rt.paths);
    if (meta) {
      rt.lastIndexedAt = meta.lastIndexedAt;
      rt.indexedCommit = meta.indexedCommit;
      rt.durationMs = meta.durationMs;
      if (meta.empty) {
        rt.status = 'empty';
        rt.graph = null;
        return;
      }
    }
    if (existsSync(rt.paths.graphJsonPath)) {
      try {
        const stat = statSync(rt.paths.graphJsonPath);
        const builtAt = meta?.lastIndexedAt ?? stat.mtime.toISOString();
        const projected = loadAndProjectGraph(rt.paths.graphJsonPath, builtAt, rt.paths.workspacePath);
        if (projected.directed) {
          rt.graph = projected;
          rt.indexedCommit = projected.builtAtCommit ?? meta?.indexedCommit ?? null;
          rt.lastIndexedAt = builtAt;
          rt.status = projected.stats.fileCount > 0 ? 'ready' : 'empty';
        }
      } catch {
        // Corrupt or outdated cache; will rebuild cleanly on demand
        rt.graph = null;
        rt.status = 'idle';
      }
    }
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

  private triggerIndex(rt: WorkspaceRuntime, git: GitInfo): Promise<void> {
    if (rt.activeRun) return rt.activeRun;

    rt.activeRun = (async () => {
      const env = await this.checkEnvironment();
      if (!env.graphifyAvailable || !env.pythonPath) {
        rt.status = 'missing_graphify';
        rt.progress = null;
        rt.error = env.error ?? 'Graphify Python package not found.';
        return;
      }

      rt.status = 'indexing';
      rt.progress = 'Starting Graphify AST extraction...';
      rt.error = null;

      ensureWorkspaceStorageDirs(rt.paths);
      const scriptPath = resolveIndexerScriptPath();
      if (!existsSync(scriptPath)) {
        rt.status = 'error';
        rt.progress = null;
        rt.error = `Indexer script missing: ${scriptPath}`;
        return;
      }

      const cliArgs = [
        scriptPath,
        '--repo',
        rt.paths.workspacePath,
        '--cache-dir',
        rt.paths.cacheDir,
        '--out',
        rt.paths.graphJsonPath,
        '--resolution',
        '1.0',
      ];
      if (git.headCommit) {
        cliArgs.push('--commit', git.headCommit);
      }
      const ignoreFile = findIgnoreFile(rt.paths.workspacePath);
      if (ignoreFile) {
        cliArgs.push('--ignore-file', ignoreFile);
      }

      const startedAt = Date.now();
      const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolveRun) => {
        const child = spawn(env.pythonPath!, cliArgs, {
          cwd: rt.paths.workspacePath,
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
          for (const line of lines) {
            if (line.startsWith('PROGRESS:')) {
              rt.progress = line.slice('PROGRESS:'.length).trim();
            }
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
      let parsed: IndexerStdoutResult | null = null;
      const lines = result.stdout.trim().split(/\r?\n/).filter(Boolean);
      const lastLine = lines[lines.length - 1];
      if (lastLine) {
        try {
          parsed = JSON.parse(lastLine) as IndexerStdoutResult;
        } catch {
          parsed = null;
        }
      }

      if (parsed?.missing_graphify) {
        rt.status = 'missing_graphify';
        rt.progress = null;
        rt.error = parsed.error ?? 'Graphify is not installed in the active Python environment.';
        return;
      }

      if (result.code !== 0 || !parsed?.ok) {
        const cleanErr =
          parsed?.error ||
          result.stderr
            .split(/\r?\n/)
            .filter((l) => !l.startsWith('PROGRESS:'))
            .join('\n')
            .trim() ||
          `Graphify exited with code ${String(result.code)}`;
        rt.status = 'error';
        rt.progress = null;
        rt.error = cleanErr;
        return;
      }

      const nowIso = new Date().toISOString();
      rt.lastIndexedAt = nowIso;
      rt.indexedCommit = git.headCommit;
      rt.durationMs = parsed.durationMs ?? durationMs;
      rt.progress = null;
      rt.error = null;

      writeWorkspaceMeta(rt.paths, {
        workspacePath: rt.paths.workspacePath,
        lastIndexedAt: nowIso,
        indexedCommit: git.headCommit,
        durationMs: rt.durationMs,
        empty: Boolean(parsed.empty),
        detectedCodeFiles: parsed.detectedCodeFiles ?? 0,
      });

      if (parsed.empty) {
        rt.graph = null;
        rt.status = 'empty';
        return;
      }

      try {
        rt.graph = loadAndProjectGraph(rt.paths.graphJsonPath, nowIso, rt.paths.workspacePath);
        rt.status = rt.graph.stats.fileCount > 0 ? 'ready' : 'empty';
      } catch (err) {
        rt.graph = null;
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
    const [env, git] = await Promise.all([
      this.checkEnvironment(),
      inspectGitRepo(rt.paths.workspacePath),
    ]);

    this.ensureGitWatcher(rt, git.gitDir);

    const isStaleCommit = Boolean(git.headCommit && rt.indexedCommit && git.headCommit !== rt.indexedCommit);
    const needsInitialIndex = rt.status === 'idle';
    const shouldAutoIndex = options.autoIndex !== false && env.graphifyAvailable && (needsInitialIndex || isStaleCommit);

    if (!env.graphifyAvailable && rt.status !== 'ready') {
      rt.status = 'missing_graphify';
      rt.error = env.error ?? 'Graphify Python package not found.';
    } else if (shouldAutoIndex && !rt.activeRun) {
      const run = this.triggerIndex(rt, git);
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
    const [env, git] = await Promise.all([
      this.checkEnvironment(true),
      inspectGitRepo(rt.paths.workspacePath),
    ]);
    this.ensureGitWatcher(rt, git.gitDir);

    const run = this.triggerIndex(rt, git);
    if (options.wait) {
      await run;
    }
    const view = await this.buildView(rt, env, git, options);
    return this.snapshot(rt, env, git, view);
  }

  /**
   * Resolve the requested graph view.
   *
   * Map is the cached AST projection. Diff recomputes the Git comparison on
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

    const overlay = applyDiffOverlay(rt.graph, result.entries);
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
