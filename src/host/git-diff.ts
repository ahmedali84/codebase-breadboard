import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  BreadboardDiffStatus,
  GitCommitSummary,
  WorkspaceGitLogResponse,
  WorkspaceGitRecencyResponse,
} from '../shared/types.js';
import { normalizePosixPath } from './projection.js';

const execFileAsync = promisify(execFile);

/** Changed-file statuses a Git comparison can report. */
export type GitDiffStatus = Exclude<BreadboardDiffStatus, 'unchanged'>;

export interface GitDiffEntry {
  readonly path: string;
  readonly status: GitDiffStatus;
}

/** One `--unified=0` diff hunk in 1-based line coordinates. */
export interface GitDiffHunk {
  readonly oldStart: number;
  readonly oldCount: number;
  readonly newStart: number;
  readonly newCount: number;
  /** Removed (`-`) line bodies from this hunk, without the leading `-`. */
  readonly removedLines?: readonly string[];
}

export interface GitDiffRequest {
  readonly base: string;
  /** null compares against the working tree. */
  readonly target: string | null;
}

export interface GitDiffResult {
  readonly status: 'ready' | 'error';
  readonly entries: readonly GitDiffEntry[];
  readonly base: string;
  readonly target: string | null;
  readonly baseCommit: string | null;
  readonly targetCommit: string | null;
  readonly truncated: boolean;
  readonly error: string | null;
}

/** Upper bound on changed files kept per comparison. */
export const MAX_DIFF_FILES = 2000;
/** Default number of first-parent commits returned for the Diff range picker. */
export const DEFAULT_GIT_LOG_LIMIT = 200;
/** Hard upper bound for `listGitCommits` callers. */
export const MAX_GIT_LOG_LIMIT = 500;
/** Default commit scan cap for `computeGitRecency`. */
export const DEFAULT_GIT_RECENCY_LIMIT = 4000;
/** Hard upper bound for `computeGitRecency` commit scan. */
export const MAX_GIT_RECENCY_LIMIT = 10_000;

const GIT_TIMEOUT_MS = 15_000;
const GIT_MAX_BUFFER = 16 * 1024 * 1024;
const MAX_REVISION_LENGTH = 256;
const FULL_SHA_RE = /^[0-9a-f]{40,64}$/i;
const HUNK_PATH_BATCH_SIZE = 100;
const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

interface GitRun {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
}

function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
  };
  // A DSH process can inherit Git's repo-override variables from a caller.
  // `-C <workspace>` must win, so drop them rather than comparing another repo.
  for (const key of [
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
    'GIT_COMMON_DIR',
    'GIT_PREFIX',
  ]) {
    delete env[key];
  }
  return env;
}

async function runGit(workspacePath: string, args: readonly string[]): Promise<GitRun> {
  try {
    const { stdout, stderr } = await execFileAsync('git', [...args], {
      cwd: workspacePath,
      timeout: GIT_TIMEOUT_MS,
      encoding: 'utf-8',
      maxBuffer: GIT_MAX_BUFFER,
      env: gitEnv(),
    });
    return { ok: true, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') };
  } catch (error) {
    const failure = error as { stdout?: unknown; stderr?: unknown; message?: unknown };
    return {
      ok: false,
      stdout: typeof failure.stdout === 'string' ? failure.stdout : '',
      stderr:
        typeof failure.stderr === 'string' && failure.stderr.trim()
          ? failure.stderr
          : typeof failure.message === 'string'
            ? failure.message
            : 'git command failed',
    };
  }
}

function cleanGitError(stderr: string, fallback: string): string {
  const line = stderr
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find(Boolean);
  if (!line) return fallback;
  return line.replace(/^(?:fatal|error):\s*/i, '');
}

function isSafeRevisionInput(value: string): boolean {
  if (!value || value.length > MAX_REVISION_LENGTH) return false;
  if (value.startsWith('-')) return false;
  // Control characters cannot appear in a Git revision expression and would
  // make command output ambiguous.
  return !/[\u0000-\u001f\u007f]/.test(value);
}

/**
 * Normalize the user-supplied comparison range.
 *
 * An empty base defaults to `HEAD`; an empty target means the working tree.
 * Only syntax is checked here. Whether a revision exists is a Git question and
 * is answered by `computeGitDiff`.
 */
export function normalizeDiffRequest(
  base: unknown,
  target: unknown,
): { readonly request: GitDiffRequest } | { readonly error: string } {
  if (base !== undefined && base !== null && typeof base !== 'string') {
    return { error: 'Base revision must be a string.' };
  }
  if (target !== undefined && target !== null && typeof target !== 'string') {
    return { error: 'Target revision must be a string.' };
  }

  const baseValue = typeof base === 'string' ? base.trim() : '';
  const targetValue = typeof target === 'string' ? target.trim() : '';
  const normalizedBase = baseValue || 'HEAD';

  if (!isSafeRevisionInput(normalizedBase)) {
    return { error: 'Base revision is invalid.' };
  }
  if (targetValue && !isSafeRevisionInput(targetValue)) {
    return { error: 'Target revision is invalid.' };
  }

  return {
    request: {
      base: normalizedBase,
      target: targetValue || null,
    },
  };
}

function formatRevisionForLabel(revision: string): string {
  return FULL_SHA_RE.test(revision) ? revision.slice(0, 7) : revision;
}

/** Human-facing label for one comparison range. */
export function diffRangeLabel(base: string, target: string | null): string {
  const baseLabel = formatRevisionForLabel(base);
  return target ? `${baseLabel}..${formatRevisionForLabel(target)}` : `${baseLabel} → working tree`;
}

function normalizeDiffPath(raw: string): string | null {
  if (!raw) return null;
  // Absolute paths and parent escapes are never workspace-relative changes.
  if (raw.startsWith('/') || raw.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(raw)) return null;
  const normalized = normalizePosixPath(raw);
  if (!normalized || normalized === '..' || normalized.startsWith('../')) return null;
  return normalized;
}

function statusFromCode(code: string): GitDiffStatus | null {
  switch (code.slice(0, 1).toUpperCase()) {
    case 'A':
      return 'added';
    case 'D':
      return 'deleted';
    case 'M':
    case 'T':
    case 'U':
    case 'X':
    case 'B':
      return 'modified';
    default:
      return null;
  }
}

/**
 * Parse `git diff --name-status -z` output.
 *
 * `-z` emits NUL-terminated tokens with no quoting: a status token followed by
 * one path. Rename/copy records carry two paths; Breadboard asks Git for
 * `--no-renames`, but the parser splits them into `D old` + `A new` so a future
 * caller cannot silently drop half of a rename.
 */
export function parseNameStatusZ(stdout: string): GitDiffEntry[] {
  const tokens = stdout.split('\0');
  const entries: GitDiffEntry[] = [];

  for (let index = 0; index < tokens.length; ) {
    const code = tokens[index] ?? '';
    index += 1;
    if (!code) continue;

    const firstChar = code.slice(0, 1).toUpperCase();
    if (firstChar === 'R' || firstChar === 'C') {
      const from = tokens[index] ?? '';
      const to = tokens[index + 1] ?? '';
      index += 2;
      const fromPath = normalizeDiffPath(from);
      const toPath = normalizeDiffPath(to);
      if (fromPath) entries.push({ path: fromPath, status: 'deleted' });
      if (toPath) entries.push({ path: toPath, status: 'added' });
      continue;
    }

    const rawPath = tokens[index] ?? '';
    index += 1;
    const status = statusFromCode(code);
    const path = normalizeDiffPath(rawPath);
    if (status && path) entries.push({ path, status });
  }

  return entries;
}

async function resolveCommit(workspacePath: string, revision: string): Promise<string | null> {
  const result = await runGit(workspacePath, [
    'rev-parse',
    '--verify',
    '--quiet',
    '--end-of-options',
    `${revision}^{commit}`,
  ]);
  if (!result.ok) return null;
  const sha = result.stdout.trim().split(/\r?\n/, 1)[0] ?? '';
  return /^[0-9a-f]{7,64}$/i.test(sha) ? sha : null;
}

function parseNulPaths(stdout: string): string[] {
  return stdout
    .split('\0')
    .map((entry) => normalizeDiffPath(entry))
    .filter((entry): entry is string => entry !== null);
}

async function listUntracked(workspacePath: string): Promise<string[]> {
  const result = await runGit(workspacePath, ['ls-files', '--others', '--exclude-standard', '-z']);
  return result.ok ? parseNulPaths(result.stdout) : [];
}

async function listTracked(workspacePath: string): Promise<string[]> {
  const result = await runGit(workspacePath, ['ls-files', '-z']);
  return result.ok ? parseNulPaths(result.stdout) : [];
}

function finishEntries(
  entries: readonly GitDiffEntry[],
  truncatedLimit = MAX_DIFF_FILES,
): { entries: GitDiffEntry[]; truncated: boolean } {
  const byPath = new Map<string, GitDiffStatus>();
  for (const entry of entries) byPath.set(entry.path, entry.status);
  const sorted = [...byPath.entries()]
    .map(([path, status]): GitDiffEntry => ({ path, status }))
    .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' }));
  if (sorted.length <= truncatedLimit) return { entries: sorted, truncated: false };
  return { entries: sorted.slice(0, truncatedLimit), truncated: true };
}

function errorResult(
  request: GitDiffRequest,
  error: string,
  baseCommit: string | null = null,
  targetCommit: string | null = null,
): GitDiffResult {
  return {
    status: 'error',
    entries: [],
    base: request.base,
    target: request.target,
    baseCommit,
    targetCommit,
    truncated: false,
    error,
  };
}

/**
 * Compare one Git revision range to the working tree or to another revision.
 *
 * All commands run through `execFile` with revisions resolved to commit SHAs
 * first, so user input can never turn into a shell or option injection.
 */
export async function computeGitDiff(
  workspacePath: string,
  request: GitDiffRequest,
  options: { readonly maxFiles?: number } = {},
): Promise<GitDiffResult> {
  const limit = Math.max(1, options.maxFiles ?? MAX_DIFF_FILES);

  const baseCommit = await resolveCommit(workspacePath, request.base);

  if (!baseCommit) {
    // A fresh repository has no HEAD yet. Comparing the working tree against
    // "nothing" is still useful: every tracked or untracked file is an addition.
    if (request.target === null && request.base === 'HEAD') {
      const tracked = await listTracked(workspacePath);
      const untracked = await listUntracked(workspacePath);
      const additions = [...tracked, ...untracked].map(
        (path): GitDiffEntry => ({ path, status: 'added' }),
      );
      const finished = finishEntries(additions, limit);
      return {
        status: 'ready',
        entries: finished.entries,
        base: request.base,
        target: null,
        baseCommit: null,
        targetCommit: null,
        truncated: finished.truncated,
        error: null,
      };
    }
    return errorResult(request, `Unknown revision "${request.base}".`);
  }

  let targetCommit: string | null = null;
  if (request.target !== null) {
    targetCommit = await resolveCommit(workspacePath, request.target);
    if (!targetCommit) {
      return errorResult(
        request,
        `Unknown revision "${request.target}".`,
        baseCommit,
      );
    }
  }

  const diffArgs = [
    'diff',
    '--no-renames',
    '--name-status',
    '-z',
    '--relative',
    baseCommit,
  ];
  if (targetCommit) diffArgs.push(targetCommit);
  diffArgs.push('--');

  const diff = await runGit(workspacePath, diffArgs);
  if (!diff.ok) {
    return errorResult(
      request,
      cleanGitError(diff.stderr, 'Git could not compute this comparison.'),
      baseCommit,
      targetCommit,
    );
  }

  const entries = parseNameStatusZ(diff.stdout);
  if (targetCommit === null) {
    for (const path of await listUntracked(workspacePath)) {
      entries.push({ path, status: 'added' });
    }
  }

  const finished = finishEntries(entries, limit);
  return {
    status: 'ready',
    entries: finished.entries,
    base: request.base,
    target: request.target,
    baseCommit,
    targetCommit,
    truncated: finished.truncated,
    error: null,
  };
}

function unescapeGitQuotedPath(raw: string): string {
  if (raw.length < 2 || !raw.startsWith('"') || !raw.endsWith('"')) return raw;
  const inner = raw.slice(1, -1);
  const bytes: number[] = [];

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i]!;
    if (ch !== '\\' || i + 1 >= inner.length) {
      for (const b of Buffer.from(ch, 'utf-8')) bytes.push(b);
      continue;
    }
    const next = inner[i + 1]!;
    if (next >= '0' && next <= '7' && i + 3 < inner.length) {
      const oct = inner.slice(i + 1, i + 4);
      if (/^[0-7]{3}$/.test(oct)) {
        bytes.push(Number.parseInt(oct, 8) & 0xff);
        i += 3;
        continue;
      }
    }
    i += 1;
    switch (next) {
      case '\\':
        bytes.push(0x5c);
        break;
      case '"':
        bytes.push(0x22);
        break;
      case 'a':
        bytes.push(0x07);
        break;
      case 'b':
        bytes.push(0x08);
        break;
      case 'f':
        bytes.push(0x0c);
        break;
      case 'n':
        bytes.push(0x0a);
        break;
      case 'r':
        bytes.push(0x0d);
        break;
      case 't':
        bytes.push(0x09);
        break;
      case 'v':
        bytes.push(0x0b);
        break;
      default:
        for (const b of Buffer.from(next, 'utf-8')) bytes.push(b);
        break;
    }
  }

  return Buffer.from(bytes).toString('utf-8');
}

function parseDstHeaderPath(rawHeaderTarget: string): string | null {
  if (!rawHeaderTarget || rawHeaderTarget === '/dev/null') return null;
  const unquoted = unescapeGitQuotedPath(rawHeaderTarget);
  const withoutPrefix = unquoted.startsWith('b/') ? unquoted.slice(2) : unquoted;
  return normalizeDiffPath(withoutPrefix);
}

/**
 * Parse `git diff --unified=0 --src-prefix=a/ --dst-prefix=b/` output into
 * per-file hunk coordinates.
 *
 * Tracks each hunk's remaining old/new line counts so file content lines that
 * happen to start with `+++ ` or `@@ ` can never be mistaken for diff headers.
 */
export function parseUnifiedHunks(stdout: string): Map<string, GitDiffHunk[]> {
  const byPath = new Map<string, GitDiffHunk[]>();
  if (!stdout) return byPath;

  const lines = stdout.split(/\r?\n/);
  let currentPath: string | null = null;
  let currentRemoved: string[] | null = null;
  let oldRemaining = 0;
  let newRemaining = 0;

  for (const line of lines) {
    if (oldRemaining > 0 || newRemaining > 0) {
      const prefix = line[0];
      if (prefix === '+') {
        newRemaining = Math.max(0, newRemaining - 1);
        continue;
      }
      if (prefix === '-') {
        currentRemoved?.push(line.slice(1));
        oldRemaining = Math.max(0, oldRemaining - 1);
        continue;
      }
      if (prefix === ' ') {
        oldRemaining = Math.max(0, oldRemaining - 1);
        newRemaining = Math.max(0, newRemaining - 1);
        continue;
      }
      if (prefix === '\\') {
        continue;
      }
      oldRemaining = 0;
      newRemaining = 0;
      currentRemoved = null;
    }

    if (line.startsWith('diff --git ')) {
      currentPath = null;
      currentRemoved = null;
      continue;
    }

    if (line.startsWith('+++ ')) {
      currentPath = parseDstHeaderPath(line.slice(4));
      currentRemoved = null;
      continue;
    }

    if (currentPath !== null && line.startsWith('@@ ')) {
      const match = HUNK_HEADER_RE.exec(line);
      if (!match) continue;
      const oldStart = Number(match[1]);
      const oldCount = match[2] === undefined ? 1 : Number(match[2]);
      const newStart = Number(match[3]);
      const newCount = match[4] === undefined ? 1 : Number(match[4]);
      if (
        !Number.isInteger(oldStart) ||
        !Number.isInteger(oldCount) ||
        !Number.isInteger(newStart) ||
        !Number.isInteger(newCount)
      ) {
        continue;
      }
      let list = byPath.get(currentPath);
      if (!list) {
        list = [];
        byPath.set(currentPath, list);
      }
      const removedLines: string[] = [];
      list.push({ oldStart, oldCount, newStart, newCount, removedLines });
      currentRemoved = removedLines;
      oldRemaining = oldCount;
      newRemaining = newCount;
    }
  }

  return byPath;
}

/**
 * Compute zero-context line hunks for a set of modified workspace-relative
 * files between `baseCommit` and either `targetCommit` or the working tree.
 *
 * Batches paths to stay well within OS argv limits and degrades gracefully
 * (omitting a batch rather than failing the Diff view) if a huge diff overflows
 * the buffer cap.
 */
export async function computeGitDiffHunks(
  workspacePath: string,
  baseCommit: string,
  targetCommit: string | null,
  filePaths: readonly string[],
): Promise<Map<string, GitDiffHunk[]>> {
  const uniquePaths: string[] = [];
  const seen = new Set<string>();
  for (const raw of filePaths) {
    const normalized = normalizeDiffPath(raw);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    uniquePaths.push(normalized);
  }

  const hunks = new Map<string, GitDiffHunk[]>();
  if (uniquePaths.length === 0) return hunks;

  for (let start = 0; start < uniquePaths.length; start += HUNK_PATH_BATCH_SIZE) {
    const batch = uniquePaths.slice(start, start + HUNK_PATH_BATCH_SIZE);
    const args = [
      '-c',
      'core.quotepath=false',
      'diff',
      '--no-renames',
      '--no-ext-diff',
      '--no-textconv',
      '--no-color',
      '--unified=0',
      '--diff-algorithm=histogram',
      '--src-prefix=a/',
      '--dst-prefix=b/',
      '--relative',
      baseCommit,
    ];
    if (targetCommit) args.push(targetCommit);
    args.push('--', ...batch);

    const diff = await runGit(workspacePath, args);
    if (!diff.ok) continue;

    for (const [path, fileHunks] of parseUnifiedHunks(diff.stdout)) {
      const existing = hunks.get(path);
      if (existing) existing.push(...fileHunks);
      else hunks.set(path, fileHunks);
    }
  }

  return hunks;
}

/**
 * Parse NUL-separated `git log -z --format=%H%x1f%h%x1f%s` output into commit
 * summaries.
 */
export function parseGitLogZ(
  stdout: string,
  headCommit: string | null = null,
): GitCommitSummary[] {
  if (!stdout) return [];
  const records = stdout.split('\0');
  const commits: GitCommitSummary[] = [];

  for (const rawRecord of records) {
    if (!rawRecord) continue;
    const sep1 = rawRecord.indexOf('\x1f');
    if (sep1 < 0) continue;
    const sep2 = rawRecord.indexOf('\x1f', sep1 + 1);
    if (sep2 < 0) continue;

    const sha = rawRecord.slice(0, sep1).trim();
    if (!/^[0-9a-f]{7,64}$/i.test(sha)) continue;
    const rawShort = rawRecord.slice(sep1 + 1, sep2).trim();
    const shortSha = rawShort || sha.slice(0, 7);
    const subject = rawRecord
      .slice(sep2 + 1)
      .replace(/[\r\n]+/g, ' ')
      .trim();

    commits.push({
      sha,
      shortSha,
      subject,
      isHead: commits.length === 0 && (headCommit === null || sha === headCommit),
    });
  }

  return commits;
}

/**
 * Read recent first-parent commits from `HEAD` for the Diff custom-range picker.
 *
 * Uses `--first-parent` so commit order is strictly linear along the current
 * branch's mainline, guaranteeing that any earlier index is strictly newer than
 * any later index.
 */
export async function listGitCommits(
  workspacePath: string,
  options: { readonly limit?: number } = {},
): Promise<WorkspaceGitLogResponse> {
  const requested = options.limit ?? DEFAULT_GIT_LOG_LIMIT;
  const limit = Math.min(MAX_GIT_LOG_LIMIT, Math.max(1, Math.trunc(requested)));

  const top = await runGit(workspacePath, ['rev-parse', '--show-toplevel']);
  if (!top.ok || !top.stdout.trim()) {
    return {
      workspacePath,
      isGitRepo: false,
      headCommit: null,
      commits: [],
      truncated: false,
      error: null,
    };
  }

  const headCommit = await resolveCommit(workspacePath, 'HEAD');
  if (!headCommit) {
    // Valid repository with an unborn HEAD (no commits yet).
    return {
      workspacePath,
      isGitRepo: true,
      headCommit: null,
      commits: [],
      truncated: false,
      error: null,
    };
  }

  const log = await runGit(workspacePath, [
    'log',
    '-z',
    '--first-parent',
    '-n',
    String(limit + 1),
    '--format=%H%x1f%h%x1f%s',
    headCommit,
  ]);
  if (!log.ok) {
    return {
      workspacePath,
      isGitRepo: true,
      headCommit,
      commits: [],
      truncated: false,
      error: cleanGitError(log.stderr, 'Git could not read commit history.'),
    };
  }

  const parsed = parseGitLogZ(log.stdout, headCommit);
  const truncated = parsed.length > limit;
  return {
    workspacePath,
    isGitRepo: true,
    headCommit,
    commits: truncated ? parsed.slice(0, limit) : parsed,
    truncated,
    error: null,
  };
}

/**
 * Parse `git log --format=%x1e%ct --name-only -z --relative` output into the
 * latest commit timestamp (Unix seconds) per workspace-relative file path.
 */
export function parseGitRecencyLogZ(
  stdout: string,
  maxCommits = DEFAULT_GIT_RECENCY_LIMIT,
): { readonly lastModifiedByPath: Record<string, number>; readonly truncated: boolean } {
  const lastModifiedByPath: Record<string, number> = {};
  if (!stdout) return { lastModifiedByPath, truncated: false };

  const tokens = stdout.split('\0');
  let currentTs: number | null = null;
  let commitCount = 0;
  let truncated = false;
  let expectFirstPathAfterHeader = false;

  for (const token of tokens) {
    if (!token) continue;
    const stripped = token.startsWith('\n') ? token.slice(1) : token;
    if (stripped.startsWith('\x1e')) {
      commitCount += 1;
      if (commitCount > maxCommits) {
        truncated = true;
        break;
      }
      const parsedTs = Number.parseInt(stripped.slice(1).trim(), 10);
      currentTs = Number.isFinite(parsedTs) && parsedTs > 0 ? parsedTs : null;
      expectFirstPathAfterHeader = true;
      continue;
    }

    if (currentTs === null) continue;
    const rawPath = expectFirstPathAfterHeader && token.startsWith('\n') ? token.slice(1) : token;
    expectFirstPathAfterHeader = false;
    const normalized = normalizeDiffPath(rawPath);
    if (!normalized) continue;
    const prev = lastModifiedByPath[normalized];
    if (prev === undefined || currentTs > prev) {
      lastModifiedByPath[normalized] = currentTs;
    }
  }

  return { lastModifiedByPath, truncated };
}

/**
 * Sample per-file last Git modification timestamps and dirty/untracked working
 * tree paths for the `Recency` heatmap lens.
 *
 * Uses a single bounded `git log` pass (`--relative`, `-z`, `--no-renames`)
 * paired with `computeGitDiff` for uncommitted changes, never mutating the repo.
 */
export async function computeGitRecency(
  workspacePath: string,
  options: { readonly maxCommits?: number } = {},
): Promise<WorkspaceGitRecencyResponse> {
  const requested = options.maxCommits ?? DEFAULT_GIT_RECENCY_LIMIT;
  const maxCommits = Math.min(MAX_GIT_RECENCY_LIMIT, Math.max(1, Math.trunc(requested)));
  const fetchedAt = Math.floor(Date.now() / 1000);

  const top = await runGit(workspacePath, ['rev-parse', '--show-toplevel']);
  if (!top.ok || !top.stdout.trim()) {
    return {
      workspacePath,
      isGitRepo: false,
      headCommit: null,
      fetchedAt,
      lastModifiedByPath: {},
      dirtyPaths: [],
      truncated: false,
      error: null,
    };
  }

  const headCommit = await resolveCommit(workspacePath, 'HEAD');
  const diffResult = await computeGitDiff(workspacePath, { base: 'HEAD', target: null });
  const dirtySet = new Set<string>();
  if (diffResult.status === 'ready') {
    for (const entry of diffResult.entries) {
      if (entry.status === 'added' || entry.status === 'modified') {
        dirtySet.add(entry.path);
      }
    }
  }
  const dirtyPaths = [...dirtySet].sort((a, b) => a.localeCompare(b));

  if (!headCommit) {
    return {
      workspacePath,
      isGitRepo: true,
      headCommit: null,
      fetchedAt,
      lastModifiedByPath: {},
      dirtyPaths,
      truncated: false,
      error: null,
    };
  }

  const log = await runGit(workspacePath, [
    'log',
    '-z',
    '--no-renames',
    '--relative',
    '-n',
    String(maxCommits + 1),
    '--format=%x1e%ct',
    '--name-only',
    headCommit,
  ]);
  if (!log.ok) {
    return {
      workspacePath,
      isGitRepo: true,
      headCommit,
      fetchedAt,
      lastModifiedByPath: {},
      dirtyPaths,
      truncated: false,
      error: cleanGitError(log.stderr, 'Git could not read file modification history.'),
    };
  }

  const parsed = parseGitRecencyLogZ(log.stdout, maxCommits);
  return {
    workspacePath,
    isGitRepo: true,
    headCommit,
    fetchedAt,
    lastModifiedByPath: parsed.lastModifiedByPath,
    dirtyPaths,
    truncated: parsed.truncated,
    error: null,
  };
}
