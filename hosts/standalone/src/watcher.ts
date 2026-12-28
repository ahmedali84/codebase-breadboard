import { existsSync, statSync, watch, type FSWatcher } from 'node:fs';
import { canonicalWorkspacePath, normalizePosixPath } from '@breadboard/core';

const IGNORED_SEGMENTS: ReadonlySet<string> = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'target',
  '.next',
  '.nuxt',
  '.cache',
  '.turbo',
  '.parcel-cache',
  '__pycache__',
  '.venv',
  'venv',
  '.idea',
  'coverage',
]);

export function shouldIgnoreWatchedPath(rawRelativePath: string): boolean {
  const normalized = normalizePosixPath(rawRelativePath);
  if (!normalized) return true;
  const parts = normalized.split('/');
  for (const part of parts) {
    if (IGNORED_SEGMENTS.has(part)) return true;
  }
  const base = parts[parts.length - 1] ?? '';
  if (
    base === '.DS_Store' ||
    base.endsWith('.tmp') ||
    base.endsWith('.swp') ||
    base.endsWith('.swo') ||
    base.endsWith('~')
  ) {
    return true;
  }
  return false;
}

export interface WorkspaceWatcherOptions {
  readonly debounceMs?: number;
  readonly onChange: (workspacePath: string, changedPaths: readonly string[]) => void;
}

/**
 * Lightweight debounced workspace watcher for live Working-tree Diff updates.
 * Degrades cleanly to a no-op if the OS/filesystem rejects recursive watching.
 */
export class WorkspaceFileWatcher {
  private readonly debounceMs: number;
  private readonly onChange: WorkspaceWatcherOptions['onChange'];
  private activeWorkspace: string | null = null;
  private watcher: FSWatcher | null = null;
  private pendingPaths = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: WorkspaceWatcherOptions) {
    this.debounceMs = Math.max(50, options.debounceMs ?? 600);
    this.onChange = options.onChange;
  }

  watchWorkspace(workspacePath: string | null): void {
    const next =
      workspacePath && existsSync(workspacePath) && statSync(workspacePath).isDirectory()
        ? canonicalWorkspacePath(workspacePath)
        : null;

    if (next === this.activeWorkspace) return;
    this.stop();
    if (!next) return;

    this.activeWorkspace = next;
    try {
      const fsWatcher = watch(next, { recursive: true, persistent: false }, (_eventType, filename) => {
        const raw = typeof filename === 'string' ? filename : '';
        if (raw && shouldIgnoreWatchedPath(raw)) return;
        this.pendingPaths.add(raw ? normalizePosixPath(raw) : '.');
        this.scheduleFlush();
      });
      fsWatcher.on('error', () => {
        // Degrade gracefully on watch errors (e.g. deleted directory or inotify cap)
        this.stop();
      });
      this.watcher = fsWatcher;
    } catch {
      this.activeWorkspace = null;
      this.watcher = null;
    }
  }

  private scheduleFlush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      const ws = this.activeWorkspace;
      if (!ws || this.pendingPaths.size === 0) return;
      const paths = [...this.pendingPaths].slice(0, 50);
      this.pendingPaths.clear();
      this.onChange(ws, paths);
    }, this.debounceMs);
  }

  stop(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pendingPaths.clear();
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {
        // ignore
      }
      this.watcher = null;
    }
    this.activeWorkspace = null;
  }

  dispose(): void {
    this.stop();
  }
}
