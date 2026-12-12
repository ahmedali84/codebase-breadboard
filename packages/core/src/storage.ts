import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

export type DataRootInput = string | (() => string);

export function resolveDataRoot(dataRoot: DataRootInput): string {
  const value = typeof dataRoot === 'function' ? dataRoot() : dataRoot;
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error('Breadboard storage requires a non-empty dataRoot directory.');
  }
  return resolve(trimmed);
}

export interface WorkspaceStoragePaths {
  readonly workspacePath: string;
  readonly workspaceKey: string;
  readonly rootDir: string;
  /** Isolated CBM_CACHE_DIR dedicated to this workspace. */
  readonly cbmCacheDir: string;
  /** Project name passed via `--name` to `codebase-memory-mcp cli index_repository`. */
  readonly cbmProjectName: string;
  /** SQLite database file written by CBM inside `cbmCacheDir`. */
  readonly cbmDbPath: string;
  readonly metaJsonPath: string;
  readonly uiStateJsonPath: string;
  readonly communitiesJsonPath: string;
}

export interface PersistedWorkspaceMeta {
  readonly workspacePath: string;
  readonly lastIndexedAt: string;
  readonly indexedCommit: string | null;
  readonly durationMs: number;
  readonly empty: boolean;
  readonly detectedCodeFiles: number;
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
  const slug =
    basename(workspacePath)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'workspace';
  const hash = createHash('sha256').update(workspacePath).digest('hex').slice(0, 12);
  return `${slug}-${hash}`;
}

export function resolveWorkspaceStorage(
  inputPath: string,
  dataRoot: DataRootInput,
): WorkspaceStoragePaths {
  const workspacePath = canonicalWorkspacePath(inputPath);
  const workspaceKey = workspaceKeyForPath(workspacePath);
  const rootDir = join(resolveDataRoot(dataRoot), 'workspaces', workspaceKey);
  const cbmCacheDir = join(rootDir, 'cbm');
  const cbmProjectName = workspaceKey;
  return {
    workspacePath,
    workspaceKey,
    rootDir,
    cbmCacheDir,
    cbmProjectName,
    cbmDbPath: join(cbmCacheDir, `${cbmProjectName}.db`),
    metaJsonPath: join(rootDir, 'meta.json'),
    uiStateJsonPath: join(rootDir, 'ui-state.json'),
    communitiesJsonPath: join(rootDir, 'communities.json'),
  };
}

/**
 * Create a directory tree and strip group/world write bits on newly created
 * segments. CBM refuses `CBM_CACHE_DIR` when an ancestor directory is
 * group- or world-writable (which can happen under permissive umasks like 0000).
 */
function ensurePrivateDirChain(targetDir: string): void {
  const missing: string[] = [];
  let cursor = resolve(targetDir);
  while (!existsSync(cursor)) {
    missing.push(cursor);
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  mkdirSync(targetDir, { recursive: true, mode: 0o700 });
  for (const dir of missing) {
    try {
      chmodSync(dir, 0o700);
    } catch {
      // Ignore platforms/filesystems without POSIX chmod support.
    }
  }
  try {
    const mode = statSync(targetDir).mode & 0o777;
    if ((mode & 0o077) !== 0) {
      chmodSync(targetDir, 0o700);
    }
  } catch {
    // Ignore
  }
}

export function ensureWorkspaceStorageDirs(paths: WorkspaceStoragePaths): void {
  ensurePrivateDirChain(paths.rootDir);
  ensurePrivateDirChain(paths.cbmCacheDir);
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

function isExistingDirectory(candidate: string): boolean {
  try {
    return existsSync(candidate) && statSync(candidate).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Scan `<dataRoot>/workspaces/<key>/meta.json` and return previously indexed
 * workspaces whose directories still exist on disk, sorted most-recently
 * indexed first.
 */
export function listCachedWorkspaces(dataRoot: DataRootInput): PersistedWorkspaceMeta[] {
  let workspacesDir: string;
  try {
    workspacesDir = join(resolveDataRoot(dataRoot), 'workspaces');
  } catch {
    return [];
  }
  if (!isExistingDirectory(workspacesDir)) return [];

  let entries;
  try {
    entries = readdirSync(workspacesDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const byCanonicalPath = new Map<string, PersistedWorkspaceMeta>();
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const metaPath = join(workspacesDir, entry.name, 'meta.json');
    if (!existsSync(metaPath)) continue;
    try {
      const raw = readFileSync(metaPath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedWorkspaceMeta>;
      if (typeof parsed.workspacePath !== 'string' || typeof parsed.lastIndexedAt !== 'string') {
        continue;
      }
      const trimmed = parsed.workspacePath.trim();
      if (!trimmed || !isExistingDirectory(trimmed)) continue;
      const canonical = canonicalWorkspacePath(trimmed);
      const record: PersistedWorkspaceMeta = {
        workspacePath: canonical,
        lastIndexedAt: parsed.lastIndexedAt,
        indexedCommit: typeof parsed.indexedCommit === 'string' ? parsed.indexedCommit : null,
        durationMs: typeof parsed.durationMs === 'number' ? parsed.durationMs : 0,
        empty: Boolean(parsed.empty),
        detectedCodeFiles: typeof parsed.detectedCodeFiles === 'number' ? parsed.detectedCodeFiles : 0,
      };
      const existing = byCanonicalPath.get(canonical);
      if (!existing || record.lastIndexedAt.localeCompare(existing.lastIndexedAt) > 0) {
        byCanonicalPath.set(canonical, record);
      }
    } catch {
      // Ignore corrupt or unreadable meta.json files.
    }
  }

  return [...byCanonicalPath.values()].sort(
    (a, b) =>
      b.lastIndexedAt.localeCompare(a.lastIndexedAt) ||
      a.workspacePath.localeCompare(b.workspacePath),
  );
}
