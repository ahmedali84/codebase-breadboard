import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';

export interface WorkspaceStoragePaths {
  readonly workspacePath: string;
  readonly workspaceKey: string;
  readonly rootDir: string;
  readonly cacheDir: string;
  readonly graphJsonPath: string;
  readonly metaJsonPath: string;
  readonly uiStateJsonPath: string;
}

export interface PersistedWorkspaceMeta {
  readonly workspacePath: string;
  readonly lastIndexedAt: string;
  readonly indexedCommit: string | null;
  readonly durationMs: number;
  readonly empty: boolean;
  readonly detectedCodeFiles: number;
}

export function getPluginDataRoot(): string {
  const profileDir = process.env.DSH_PROFILE_DIR?.trim();
  if (profileDir) {
    return join(profileDir, 'data', 'breadboard');
  }
  const dshHome = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh');
  return join(dshHome, 'data', 'breadboard');
}

export function canonicalWorkspacePath(inputPath: string): string {
  const abs = resolve(inputPath);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

export function workspaceKeyForPath(workspacePath: string): string {
  const slug = basename(workspacePath)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'workspace';
  const hash = createHash('sha256').update(workspacePath).digest('hex').slice(0, 12);
  return `${slug}-${hash}`;
}

export function resolveWorkspaceStorage(inputPath: string): WorkspaceStoragePaths {
  const workspacePath = canonicalWorkspacePath(inputPath);
  const workspaceKey = workspaceKeyForPath(workspacePath);
  const rootDir = join(getPluginDataRoot(), 'workspaces', workspaceKey);
  return {
    workspacePath,
    workspaceKey,
    rootDir,
    cacheDir: join(rootDir, 'cache'),
    graphJsonPath: join(rootDir, 'graph.json'),
    metaJsonPath: join(rootDir, 'meta.json'),
    uiStateJsonPath: join(rootDir, 'ui-state.json'),
  };
}

export function ensureWorkspaceStorageDirs(paths: WorkspaceStoragePaths): void {
  mkdirSync(paths.rootDir, { recursive: true });
  mkdirSync(paths.cacheDir, { recursive: true });
}

export function readWorkspaceMeta(paths: WorkspaceStoragePaths): PersistedWorkspaceMeta | null {
  if (!existsSync(paths.metaJsonPath)) return null;
  try {
    const raw = readFileSync(paths.metaJsonPath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PersistedWorkspaceMeta>;
    if (typeof parsed.lastIndexedAt !== 'string') return null;
    return {
      workspacePath: typeof parsed.workspacePath === 'string' ? parsed.workspacePath : paths.workspacePath,
      lastIndexedAt: parsed.lastIndexedAt,
      indexedCommit: typeof parsed.indexedCommit === 'string' ? parsed.indexedCommit : null,
      durationMs: typeof parsed.durationMs === 'number' ? parsed.durationMs : 0,
      empty: Boolean(parsed.empty),
      detectedCodeFiles: typeof parsed.detectedCodeFiles === 'number' ? parsed.detectedCodeFiles : 0,
    };
  } catch {
    return null;
  }
}

export function writeWorkspaceMeta(paths: WorkspaceStoragePaths, meta: PersistedWorkspaceMeta): void {
  ensureWorkspaceStorageDirs(paths);
  writeFileSync(paths.metaJsonPath, JSON.stringify(meta, null, 2), 'utf-8');
}
