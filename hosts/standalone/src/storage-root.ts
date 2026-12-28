import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { canonicalWorkspacePath, listCachedWorkspaces } from '@breadboard/core';
import type { EditorPresetId, StandaloneSettings, WorkspaceSummary } from './shared-types.js';

export const DEFAULT_STANDALONE_PORT = 4317;
export const DEFAULT_STANDALONE_HOST = '127.0.0.1';

const VALID_EDITORS: ReadonlySet<string> = new Set<EditorPresetId>([
  'auto',
  'antigravity',
  'cursor',
  'code',
  'zed',
  'subl',
  'idea',
  'webstorm',
  'system',
  'custom',
]);

export interface DaemonLockInfo {
  readonly port: number;
  readonly host: string;
  readonly pid: number;
  readonly token: string;
  readonly dataRoot: string;
  readonly startedAt: string;
}

export interface PersistedWorkspaceEntry {
  readonly path: string;
  readonly pinned: boolean;
  readonly lastOpenedAt: string;
}

export interface PersistedWorkspacesFile {
  readonly version: 1;
  readonly activeWorkspace: string | null;
  readonly entries: readonly PersistedWorkspaceEntry[];
}

export function resolveStandaloneDataRoot(explicitDir?: string | null): string {
  const fromArg = explicitDir?.trim();
  if (fromArg) return resolve(fromArg);

  const fromEnv = process.env.BREADBOARD_DATA_DIR?.trim();
  if (fromEnv) return resolve(fromEnv);

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA?.trim() || join(homedir(), 'AppData', 'Local');
    return join(localAppData, 'breadboard');
  }

  const xdg = process.env.XDG_DATA_HOME?.trim();
  const base = xdg && xdg.startsWith('/') ? xdg : join(homedir(), '.local', 'share');
  return join(base, 'breadboard');
}

function ensurePrivateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    // Ignore on platforms without POSIX chmod
  }
}

function writeJsonAtomic(filePath: string, value: unknown, mode = 0o600): void {
  const dir = resolve(filePath, '..');
  ensurePrivateDir(dir);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode });
  try {
    chmodSync(tmpPath, mode);
  } catch {
    // Ignore on Windows
  }
  renameSync(tmpPath, filePath);
}

export function daemonLockPath(dataRoot: string): string {
  return join(resolve(dataRoot), 'daemon.json');
}

export function readDaemonLock(dataRoot: string): DaemonLockInfo | null {
  const filePath = daemonLockPath(dataRoot);
  if (!existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<DaemonLockInfo>;
    if (
      typeof parsed.port !== 'number' ||
      typeof parsed.host !== 'string' ||
      typeof parsed.pid !== 'number' ||
      typeof parsed.token !== 'string' ||
      !parsed.token
    ) {
      return null;
    }
    return {
      port: parsed.port,
      host: parsed.host,
      pid: parsed.pid,
      token: parsed.token,
      dataRoot: typeof parsed.dataRoot === 'string' ? parsed.dataRoot : resolve(dataRoot),
      startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : '',
    };
  } catch {
    return null;
  }
}

export function writeDaemonLock(dataRoot: string, info: DaemonLockInfo): void {
  writeJsonAtomic(daemonLockPath(dataRoot), info, 0o600);
}

export function clearDaemonLock(dataRoot: string, expectedToken?: string): void {
  const filePath = daemonLockPath(dataRoot);
  if (!existsSync(filePath)) return;
  if (expectedToken) {
    const existing = readDaemonLock(dataRoot);
    if (existing && existing.token !== expectedToken) return;
  }
  try {
    unlinkSync(filePath);
  } catch {
    // Ignore ENOENT
  }
}

export function defaultStandaloneSettings(): StandaloneSettings {
  return {
    editor: 'auto',
    customEditorCommand: '',
    followMcp: true,
    liveDiffWatcher: true,
  };
}

export function normalizeStandaloneSettings(
  input: Partial<StandaloneSettings> | null | undefined,
): StandaloneSettings {
  const defaults = defaultStandaloneSettings();
  const editor =
    typeof input?.editor === 'string' && VALID_EDITORS.has(input.editor)
      ? (input.editor as EditorPresetId)
      : defaults.editor;
  const customEditorCommand =
    typeof input?.customEditorCommand === 'string' ? input.customEditorCommand.trim() : '';
  const followMcp = typeof input?.followMcp === 'boolean' ? input.followMcp : defaults.followMcp;
  const liveDiffWatcher =
    typeof input?.liveDiffWatcher === 'boolean'
      ? input.liveDiffWatcher
      : defaults.liveDiffWatcher;
  return { editor, customEditorCommand, followMcp, liveDiffWatcher };
}

export function settingsPath(dataRoot: string): string {
  return join(resolve(dataRoot), 'settings.json');
}

export function readStandaloneSettings(dataRoot: string): StandaloneSettings {
  const filePath = settingsPath(dataRoot);
  if (!existsSync(filePath)) return defaultStandaloneSettings();
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<StandaloneSettings>;
    return normalizeStandaloneSettings(parsed);
  } catch {
    return defaultStandaloneSettings();
  }
}

export function writeStandaloneSettings(
  dataRoot: string,
  next: Partial<StandaloneSettings>,
): StandaloneSettings {
  const current = readStandaloneSettings(dataRoot);
  const merged = normalizeStandaloneSettings({ ...current, ...next });
  writeJsonAtomic(settingsPath(dataRoot), merged, 0o600);
  return merged;
}

export function workspacesFilePath(dataRoot: string): string {
  return join(resolve(dataRoot), 'workspaces.json');
}

function isExistingDir(dirPath: string): boolean {
  try {
    return existsSync(dirPath) && statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

export function readPersistedWorkspaces(dataRoot: string): PersistedWorkspacesFile {
  const filePath = workspacesFilePath(dataRoot);
  if (!existsSync(filePath)) {
    return { version: 1, activeWorkspace: null, entries: [] };
  }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<PersistedWorkspacesFile>;
    const seen = new Set<string>();
    const entries: PersistedWorkspaceEntry[] = [];
    for (const raw of Array.isArray(parsed.entries) ? parsed.entries : []) {
      if (!raw || typeof raw.path !== 'string' || !isExistingDir(raw.path)) continue;
      const canonical = canonicalWorkspacePath(raw.path);
      if (seen.has(canonical)) continue;
      seen.add(canonical);
      entries.push({
        path: canonical,
        pinned: Boolean(raw.pinned),
        lastOpenedAt: typeof raw.lastOpenedAt === 'string' ? raw.lastOpenedAt : new Date(0).toISOString(),
      });
    }
    const active =
      typeof parsed.activeWorkspace === 'string' && isExistingDir(parsed.activeWorkspace)
        ? canonicalWorkspacePath(parsed.activeWorkspace)
        : null;
    return { version: 1, activeWorkspace: active, entries };
  } catch {
    return { version: 1, activeWorkspace: null, entries: [] };
  }
}

export function writePersistedWorkspaces(dataRoot: string, state: PersistedWorkspacesFile): void {
  writeJsonAtomic(workspacesFilePath(dataRoot), state, 0o600);
}

export function recordOpenedWorkspace(
  dataRoot: string,
  workspacePath: string,
  options: { readonly setActive?: boolean } = {},
): PersistedWorkspacesFile {
  const canonical = canonicalWorkspacePath(workspacePath);
  const current = readPersistedWorkspaces(dataRoot);
  const nowIso = new Date().toISOString();
  const existing = current.entries.find((e) => e.path === canonical);
  const nextEntry: PersistedWorkspaceEntry = {
    path: canonical,
    pinned: existing?.pinned ?? false,
    lastOpenedAt: nowIso,
  };
  const rest = current.entries.filter((e) => e.path !== canonical);
  const entries = [nextEntry, ...rest].slice(0, 40);
  const next: PersistedWorkspacesFile = {
    version: 1,
    activeWorkspace: options.setActive === false ? current.activeWorkspace : canonical,
    entries,
  };
  writePersistedWorkspaces(dataRoot, next);
  return next;
}

export function setWorkspacePinned(
  dataRoot: string,
  workspacePath: string,
  pinned: boolean,
): PersistedWorkspacesFile {
  const canonical = canonicalWorkspacePath(workspacePath);
  const current = readPersistedWorkspaces(dataRoot);
  const nowIso = new Date().toISOString();
  const existing = current.entries.find((e) => e.path === canonical);
  const nextEntries = existing
    ? current.entries.map((e) => (e.path === canonical ? { ...e, pinned } : e))
    : [{ path: canonical, pinned, lastOpenedAt: nowIso }, ...current.entries];
  const next: PersistedWorkspacesFile = {
    ...current,
    entries: nextEntries,
  };
  writePersistedWorkspaces(dataRoot, next);
  return next;
}

export function removeRecentWorkspace(
  dataRoot: string,
  workspacePath: string,
): PersistedWorkspacesFile {
  const canonical = canonicalWorkspacePath(workspacePath);
  const current = readPersistedWorkspaces(dataRoot);
  const entries = current.entries.filter((e) => e.path !== canonical);
  const activeWorkspace =
    current.activeWorkspace === canonical ? (entries[0]?.path ?? null) : current.activeWorkspace;
  const next: PersistedWorkspacesFile = {
    version: 1,
    activeWorkspace,
    entries,
  };
  writePersistedWorkspaces(dataRoot, next);
  return next;
}

export interface McpWorkspacePresence {
  readonly clientName: string | null;
  readonly lastSeenAt: string;
}

/**
 * Merge persisted recent/pinned workspaces, CBM-cached workspaces on disk,
 * and live MCP-active workspaces into one sorted summary list.
 */
export function buildWorkspaceSummaries(
  dataRoot: string,
  mcpPresenceByPath: ReadonlyMap<string, McpWorkspacePresence>,
  mcpActiveWindowMs = 15 * 60 * 1000,
): { readonly activeWorkspace: string | null; readonly workspaces: WorkspaceSummary[] } {
  const persisted = readPersistedWorkspaces(dataRoot);
  const cached = listCachedWorkspaces(dataRoot);
  const cachedByPath = new Map(cached.map((meta) => [meta.workspacePath, meta]));
  const persistedByPath = new Map(persisted.entries.map((entry) => [entry.path, entry]));

  const allPaths = new Set<string>();
  for (const entry of persisted.entries) allPaths.add(entry.path);
  for (const meta of cached) allPaths.add(meta.workspacePath);
  for (const path of mcpPresenceByPath.keys()) {
    if (isExistingDir(path)) allPaths.add(path);
  }
  if (persisted.activeWorkspace && isExistingDir(persisted.activeWorkspace)) {
    allPaths.add(persisted.activeWorkspace);
  }

  const now = Date.now();
  const summaries: WorkspaceSummary[] = [];
  for (const dirPath of allPaths) {
    const p = persistedByPath.get(dirPath);
    const c = cachedByPath.get(dirPath);
    const m = mcpPresenceByPath.get(dirPath);
    const mcpTs = m ? Date.parse(m.lastSeenAt) : NaN;
    const mcpActive = Number.isFinite(mcpTs) && now - mcpTs <= mcpActiveWindowMs;
    summaries.push({
      path: dirPath,
      name: basename(dirPath) || dirPath,
      pinned: p?.pinned ?? false,
      lastOpenedAt: p?.lastOpenedAt ?? null,
      lastIndexedAt: c?.lastIndexedAt ?? null,
      detectedCodeFiles: c ? c.detectedCodeFiles : null,
      mcpActive,
      mcpClientName: m?.clientName ?? null,
      mcpLastSeenAt: m?.lastSeenAt ?? null,
    });
  }

  summaries.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.mcpActive !== b.mcpActive) return a.mcpActive ? -1 : 1;
    const aTime = a.lastOpenedAt ?? a.mcpLastSeenAt ?? a.lastIndexedAt ?? '';
    const bTime = b.lastOpenedAt ?? b.mcpLastSeenAt ?? b.lastIndexedAt ?? '';
    if (aTime !== bTime) return bTime.localeCompare(aTime);
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  const activeWorkspace = persisted.activeWorkspace ?? summaries[0]?.path ?? null;
  return { activeWorkspace, workspaces: summaries };
}
