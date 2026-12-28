import { execFile } from 'node:child_process';
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import {
  canonicalWorkspacePath,
  diffRangeLabel,
  normalizeDiffRequest,
} from '@breadboard/core';
import {
  buildUnifiedDiffFromTexts,
  inferPreviewLanguage,
  parseUnifiedDiff,
} from '@breadboard/ui/preview';
import type { FileDiffPreviewResponse, FilePreviewResponse } from './shared-types.js';

export { inferPreviewLanguage };

const execFileAsync = promisify(execFile);

export const DEFAULT_PREVIEW_MAX_BYTES = 512 * 1024;
const BINARY_SNIFF_BYTES = 8 * 1024;
const GIT_DIFF_TIMEOUT_MS = 15_000;
const GIT_DIFF_MAX_BUFFER = 8 * 1024 * 1024;

function sanitizedGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
  };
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

function cleanGitError(stderr: string, fallback: string): string {
  const line = stderr
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find(Boolean);
  if (!line) return fallback;
  return line.replace(/^(?:fatal|error):\s*/i, '');
}

async function runGitCommand(
  workspacePath: string,
  args: readonly string[],
): Promise<{ readonly ok: boolean; readonly stdout: string; readonly stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync('git', [...args], {
      cwd: workspacePath,
      timeout: GIT_DIFF_TIMEOUT_MS,
      encoding: 'utf8',
      maxBuffer: GIT_DIFF_MAX_BUFFER,
      env: sanitizedGitEnv(),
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

/**
 * Safely validate a workspace-relative path stays strictly inside the workspace
 * directory without requiring the file to currently exist on disk (needed for
 * deleted files and historical commit-range diffs).
 */
export function resolveWorkspacePathInRepo(
  workspacePath: string,
  relFilePath: string,
): { readonly workspacePath: string; readonly relativePath: string } | { readonly error: string } {
  const trimmedRel = relFilePath.trim();
  if (!trimmedRel) return { error: 'filePath is required.' };
  if (/[\u0000-\u001f\u007f]/.test(trimmedRel)) {
    return { error: 'File path contains invalid control characters.' };
  }

  const root = canonicalWorkspacePath(workspacePath);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    return { error: `Workspace does not exist: ${workspacePath}` };
  }

  const candidate = resolve(root, trimmedRel);
  const rel = relative(root, candidate);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    return { error: 'File path escapes the workspace boundary.' };
  }

  if (existsSync(candidate)) {
    const canonicalCandidate = canonicalWorkspacePath(candidate);
    const canonicalRel = relative(root, canonicalCandidate);
    if (!canonicalRel || canonicalRel.startsWith('..') || isAbsolute(canonicalRel)) {
      return { error: 'File symlink escapes the workspace boundary.' };
    }
    return {
      workspacePath: root,
      relativePath: canonicalRel.replace(/\\/g, '/'),
    };
  }

  return {
    workspacePath: root,
    relativePath: rel.replace(/\\/g, '/'),
  };
}

/**
 * Safely resolve a workspace-relative file path and verify it stays strictly
 * inside the workspace directory (including symlink targets) and points at an
 * existing regular file.
 */
export function resolveSafeWorkspaceFile(
  workspacePath: string,
  relFilePath: string,
): { readonly workspacePath: string; readonly filePath: string; readonly relativePath: string } | { readonly error: string } {
  const trimmedRel = relFilePath.trim();
  if (!trimmedRel) return { error: 'filePath is required.' };

  const root = canonicalWorkspacePath(workspacePath);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    return { error: `Workspace does not exist: ${workspacePath}` };
  }

  const candidate = resolve(root, trimmedRel);
  const rel = relative(root, candidate);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    return { error: 'File path escapes the workspace boundary.' };
  }
  if (!existsSync(candidate) || !statSync(candidate).isFile()) {
    return { error: `File not found: ${trimmedRel}` };
  }

  const canonicalFile = canonicalWorkspacePath(candidate);
  const canonicalRel = relative(root, canonicalFile);
  if (!canonicalRel || canonicalRel.startsWith('..') || isAbsolute(canonicalRel)) {
    return { error: 'File symlink escapes the workspace boundary.' };
  }

  return {
    workspacePath: root,
    filePath: canonicalFile,
    relativePath: canonicalRel.replace(/\\/g, '/'),
  };
}

function looksBinary(buffer: Buffer): boolean {
  const limit = Math.min(buffer.byteLength, BINARY_SNIFF_BYTES);
  for (let i = 0; i < limit; i += 1) {
    if (buffer[i] === 0) return true;
  }
  return false;
}

/**
 * Read a workspace-relative file safely for in-UI read-only code preview.
 * Caps reads at `maxBytes` (default 512 KiB) and detects binary payloads.
 */
export function readWorkspaceFileForPreview(
  workspacePath: string,
  relFilePath: string,
  options: { readonly maxBytes?: number } = {},
): { readonly preview: FilePreviewResponse } | { readonly error: string; readonly status: number } {
  const resolved = resolveSafeWorkspaceFile(workspacePath, relFilePath);
  if ('error' in resolved) {
    return { error: resolved.error, status: resolved.error.includes('not found') ? 404 : 400 };
  }

  const maxBytes = Math.max(1024, Math.trunc(options.maxBytes ?? DEFAULT_PREVIEW_MAX_BYTES));
  const stat = statSync(resolved.filePath);
  const totalBytes = stat.size;
  const bytesToRead = Math.min(totalBytes, maxBytes);
  const truncated = totalBytes > maxBytes;

  const buf = Buffer.alloc(bytesToRead);
  if (bytesToRead > 0) {
    const fd = openSync(resolved.filePath, 'r');
    try {
      let offset = 0;
      while (offset < bytesToRead) {
        const n = readSync(fd, buf, offset, bytesToRead - offset, offset);
        if (n <= 0) break;
        offset += n;
      }
    } finally {
      closeSync(fd);
    }
  }

  const language = inferPreviewLanguage(resolved.relativePath);
  if (looksBinary(buf)) {
    return {
      preview: {
        workspacePath: resolved.workspacePath,
        filePath: resolved.relativePath,
        language,
        content: '',
        lineCount: 0,
        totalBytes,
        truncated,
        binary: true,
      },
    };
  }

  let content = buf.toString('utf8');
  if (truncated) {
    const lastNewline = content.lastIndexOf('\n');
    if (lastNewline > 0) {
      content = content.slice(0, lastNewline);
    }
  }
  const lineCount = content.length === 0 ? 0 : content.split(/\r?\n/).length;

  return {
    preview: {
      workspacePath: resolved.workspacePath,
      filePath: resolved.relativePath,
      language,
      content,
      lineCount,
      totalBytes,
      truncated,
      binary: false,
    },
  };
}

/**
 * Compute a safe unified diff (`-U3`) for a single file within a Git workspace,
 * supporting both working-tree diffs (`target === null`, including untracked and
 * deleted files) and arbitrary commit ranges (`base..target`).
 */
export async function readWorkspaceFileDiffForPreview(
  workspacePath: string,
  relFilePath: string,
  options: {
    readonly base?: string;
    readonly target?: string | null;
    readonly maxBytes?: number;
  } = {},
): Promise<
  { readonly diff: FileDiffPreviewResponse } | { readonly error: string; readonly status: number }
> {
  const resolved = resolveWorkspacePathInRepo(workspacePath, relFilePath);
  if ('error' in resolved) {
    return { error: resolved.error, status: 400 };
  }

  const normalized = normalizeDiffRequest(options.base, options.target);
  if ('error' in normalized) {
    return { error: normalized.error, status: 400 };
  }

  const { base, target } = normalized.request;
  const maxBytes = Math.max(1024, Math.trunc(options.maxBytes ?? DEFAULT_PREVIEW_MAX_BYTES));
  const language = inferPreviewLanguage(resolved.relativePath);
  const rangeLabel = diffRangeLabel(base, target);

  const diffArgs = [
    '-C',
    resolved.workspacePath,
    'diff',
    '--no-renames',
    '--no-ext-diff',
    '--no-color',
    '-U3',
    base,
    ...(target ? [target] : []),
    '--',
    resolved.relativePath,
  ];

  const diffRun = await runGitCommand(resolved.workspacePath, diffArgs);
  if (!diffRun.ok) {
    return {
      error: cleanGitError(diffRun.stderr, `Could not compute git diff for ${resolved.relativePath}.`),
      status: 400,
    };
  }

  let rawPatch = diffRun.stdout;

  // `git diff <base>` omits untracked working-tree files; detect and synthesize an added diff
  if (!rawPatch.trim() && target === null) {
    const untrackedRun = await runGitCommand(resolved.workspacePath, [
      '-C',
      resolved.workspacePath,
      'ls-files',
      '--others',
      '--exclude-standard',
      '--',
      resolved.relativePath,
    ]);
    const isUntracked =
      untrackedRun.ok &&
      untrackedRun.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .includes(resolved.relativePath);

    if (isUntracked) {
      const fileResult = readWorkspaceFileForPreview(
        resolved.workspacePath,
        resolved.relativePath,
        { maxBytes },
      );
      if ('error' in fileResult) {
        return fileResult;
      }
      const { preview } = fileResult;
      if (preview.binary) {
        return {
          diff: {
            workspacePath: resolved.workspacePath,
            filePath: resolved.relativePath,
            language,
            base,
            target,
            rangeLabel,
            status: 'added',
            additions: 0,
            deletions: 0,
            hunks: [],
            binary: true,
            truncated: preview.truncated,
            totalBytes: preview.totalBytes,
          },
        };
      }
      const synthesized = buildUnifiedDiffFromTexts(null, preview.content);
      return {
        diff: {
          workspacePath: resolved.workspacePath,
          filePath: resolved.relativePath,
          language,
          base,
          target,
          rangeLabel,
          status: 'added',
          additions: synthesized.additions,
          deletions: synthesized.deletions,
          hunks: synthesized.hunks,
          binary: false,
          truncated: preview.truncated,
          totalBytes: preview.totalBytes,
        },
      };
    }
  }

  const totalBytes = Buffer.byteLength(rawPatch, 'utf8');
  let truncated = false;
  if (totalBytes > maxBytes) {
    truncated = true;
    rawPatch = Buffer.from(rawPatch, 'utf8').subarray(0, maxBytes).toString('utf8');
    const lastNewline = rawPatch.lastIndexOf('\n');
    if (lastNewline > 0) {
      rawPatch = rawPatch.slice(0, lastNewline);
    }
  }

  const parsed = parseUnifiedDiff(rawPatch);

  return {
    diff: {
      workspacePath: resolved.workspacePath,
      filePath: resolved.relativePath,
      language,
      base,
      target,
      rangeLabel,
      status: parsed.status,
      additions: parsed.additions,
      deletions: parsed.deletions,
      hunks: parsed.hunks,
      binary: parsed.binary,
      truncated,
      totalBytes,
    },
  };
}

/** Open a URL in the user's default desktop browser (used by CLI startup unless `--no-open`). */
export function openUrlInBrowser(url: string): void {
  try {
    if (process.platform === 'darwin') {
      execFile('open', [url], () => {});
    } else if (process.platform === 'win32') {
      execFile('cmd', ['/c', 'start', '', url], () => {});
    } else {
      execFile('xdg-open', [url], () => {});
    }
  } catch {
    // Ignore headless environments without a browser launcher
  }
}
