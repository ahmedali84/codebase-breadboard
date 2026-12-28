import type { BreadboardDiffStatus } from '@breadboard/core/shared';

export type CodePreviewMode = 'file' | 'diff';

export interface CodePreviewFileData {
  readonly filePath: string;
  readonly language: string;
  readonly content: string;
  readonly lineCount: number;
  readonly totalBytes: number;
  readonly truncated: boolean;
  readonly binary: boolean;
}

export type CodePreviewDiffLineKind = 'context' | 'add' | 'delete';

export interface CodePreviewDiffLine {
  readonly kind: CodePreviewDiffLineKind;
  readonly oldLine: number | null;
  readonly newLine: number | null;
  readonly text: string;
}

export interface CodePreviewDiffHunk {
  readonly header: string;
  readonly oldStart: number;
  readonly oldCount: number;
  readonly newStart: number;
  readonly newCount: number;
  readonly lines: readonly CodePreviewDiffLine[];
}

export interface CodePreviewDiffData {
  readonly filePath: string;
  readonly language: string;
  readonly base: string;
  readonly target: string | null;
  readonly rangeLabel: string;
  readonly status: BreadboardDiffStatus;
  readonly additions: number;
  readonly deletions: number;
  readonly hunks: readonly CodePreviewDiffHunk[];
  readonly binary: boolean;
  readonly truncated: boolean;
  readonly totalBytes?: number;
}

export interface CodePreviewExternalLink {
  readonly label: string;
  readonly href: string;
  readonly title?: string;
}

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

/** Browser-pure language inference from a POSIX or Windows file path. */
export function inferPreviewLanguage(filePath: string): string {
  const lower = filePath.trim().replace(/\\/g, '/').toLowerCase();
  const slash = lower.lastIndexOf('/');
  const base = slash >= 0 ? lower.slice(slash + 1) : lower;
  if (base === 'dockerfile' || base === 'containerfile' || base === 'makefile') {
    return 'shell';
  }
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return 'text';
  return EXT_TO_LANGUAGE[base.slice(dot)] ?? 'text';
}
