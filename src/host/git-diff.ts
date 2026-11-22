import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { BreadboardDiffStatus } from '../shared/types.js';
import { normalizePosixPath } from './projection.js';

const execFileAsync = promisify(execFile);

/** Changed-file statuses a Git comparison can report. */
export type GitDiffStatus = Exclude<BreadboardDiffStatus, 'unchanged'>;

export interface GitDiffEntry {
  readonly path: string;
  readonly status: GitDiffStatus;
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

const GIT_TIMEOUT_MS = 15_000;
const GIT_MAX_BUFFER = 8 * 1024 * 1024;
const MAX_REVISION_LENGTH = 256;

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

/** Human-facing label for one comparison range. */
export function diffRangeLabel(base: string, target: string | null): string {
  return target ? `${base}..${target}` : `${base} → working tree`;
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
