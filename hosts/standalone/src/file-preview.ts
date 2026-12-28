import { execFile } from 'node:child_process';
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import { extname, isAbsolute, relative, resolve } from 'node:path';
import { canonicalWorkspacePath } from '@breadboard/core';
import type { FilePreviewResponse } from './shared-types.js';

export const DEFAULT_PREVIEW_MAX_BYTES = 512 * 1024;
const BINARY_SNIFF_BYTES = 8 * 1024;

const EXT_TO_LANGUAGE: Readonly<Record<string, string>> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.py': 'python',
  '.pyi': 'python',
  '.rs': 'rust',
  '.go': 'go',
  '.java': 'java',
  '.kt': 'kotlin',
  '.kts': 'kotlin',
  '.c': 'c',
  '.h': 'c',
  '.cc': 'cpp',
  '.cpp': 'cpp',
  '.cxx': 'cpp',
  '.hpp': 'cpp',
  '.cs': 'csharp',
  '.rb': 'ruby',
  '.php': 'php',
  '.swift': 'swift',
  '.sh': 'shell',
  '.bash': 'shell',
  '.zsh': 'shell',
  '.fish': 'shell',
  '.ps1': 'shell',
  '.sql': 'sql',
  '.json': 'json',
  '.jsonc': 'json',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.toml': 'toml',
  '.md': 'markdown',
  '.mdx': 'markdown',
  '.css': 'css',
  '.scss': 'css',
  '.less': 'css',
  '.html': 'html',
  '.htm': 'html',
  '.xml': 'html',
  '.svg': 'html',
};

export function inferPreviewLanguage(filePath: string): string {
  const lower = filePath.trim().toLowerCase();
  const slash = lower.lastIndexOf('/');
  const base = slash >= 0 ? lower.slice(slash + 1) : lower;
  if (base === 'dockerfile' || base === 'containerfile' || base === 'makefile') {
    return 'shell';
  }
  const ext = extname(base);
  return EXT_TO_LANGUAGE[ext] ?? 'text';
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
