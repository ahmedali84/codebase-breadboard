import { execFile, spawn } from 'node:child_process';
import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, relative, resolve } from 'node:path';
import { canonicalWorkspacePath } from '@breadboard/core';
import type { DetectedEditor, EditorPresetId, StandaloneSettings } from './shared-types.js';

interface EditorSpec {
  readonly id: Exclude<EditorPresetId, 'auto' | 'custom' | 'system'>;
  readonly label: string;
  readonly commands: readonly string[];
  readonly extraPaths?: () => readonly string[];
  readonly buildArgs: (filePath: string, line?: number) => string[];
}

const EDITOR_SPECS: readonly EditorSpec[] = [
  {
    id: 'antigravity',
    label: 'Antigravity',
    commands: ['antigravity', 'agy'],
    extraPaths: () => [
      join(homedir(), '.gemini', 'antigravity', 'bin', 'antigravity'),
      join(homedir(), '.gemini', 'antigravity-cli', 'bin', 'agy'),
    ],
    buildArgs: (file, line) => (line ? ['--goto', `${file}:${line}`] : [file]),
  },
  {
    id: 'cursor',
    label: 'Cursor',
    commands: ['cursor'],
    buildArgs: (file, line) => (line ? ['--goto', `${file}:${line}`] : [file]),
  },
  {
    id: 'code',
    label: 'VS Code',
    commands: ['code'],
    buildArgs: (file, line) => (line ? ['--goto', `${file}:${line}`] : [file]),
  },
  {
    id: 'zed',
    label: 'Zed',
    commands: ['zed', 'zeditor'],
    buildArgs: (file, line) => (line ? [`${file}:${line}`] : [file]),
  },
  {
    id: 'subl',
    label: 'Sublime Text',
    commands: ['subl'],
    buildArgs: (file, line) => (line ? [`${file}:${line}`] : [file]),
  },
  {
    id: 'webstorm',
    label: 'WebStorm',
    commands: ['webstorm'],
    buildArgs: (file, line) => (line ? ['--line', String(line), file] : [file]),
  },
  {
    id: 'idea',
    label: 'IntelliJ IDEA',
    commands: ['idea'],
    buildArgs: (file, line) => (line ? ['--line', String(line), file] : [file]),
  },
];

function isExecutableFile(candidate: string): boolean {
  try {
    if (!existsSync(candidate) || !statSync(candidate).isFile()) return false;
    if (process.platform !== 'win32') {
      accessSync(candidate, constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

export function findExecutableOnPath(
  command: string,
  extraPaths: readonly string[] = [],
  envPath: string | undefined = process.env.PATH,
): string | null {
  if (!command) return null;
  if (isAbsolute(command)) {
    return isExecutableFile(command) ? command : null;
  }

  const dirs = (envPath ?? '').split(delimiter).filter(Boolean);
  const exts =
    process.platform === 'win32'
      ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
      : [''];

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = join(dir, `${command}${ext}`);
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  for (const extra of extraPaths) {
    if (isExecutableFile(extra)) return extra;
  }
  return null;
}

export function detectInstalledEditors(envPath: string | undefined = process.env.PATH): DetectedEditor[] {
  const results: DetectedEditor[] = [];
  for (const spec of EDITOR_SPECS) {
    let foundPath: string | null = null;
    for (const cmd of spec.commands) {
      foundPath = findExecutableOnPath(cmd, spec.extraPaths?.() ?? [], envPath);
      if (foundPath) break;
    }
    results.push({
      id: spec.id,
      label: spec.label,
      command: foundPath ?? spec.commands[0]!,
      available: foundPath !== null,
    });
  }

  const systemCmd =
    process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  results.push({
    id: 'system',
    label: 'System Default',
    command: systemCmd,
    available: true,
  });

  return results;
}

/**
 * Parse a custom editor command template like `code --goto {file}:{line}` into
 * `[executable, ...args]` without invoking a shell. Supports single/double quotes.
 */
export function parseCustomEditorCommand(
  template: string,
  absFilePath: string,
  line?: number,
): { readonly command: string; readonly args: readonly string[] } | { readonly error: string } {
  const trimmed = template.trim();
  if (!trimmed) {
    return { error: 'Custom editor command is empty.' };
  }

  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escaping = false;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escaping = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (escaping) current += '\\';
  if (quote) return { error: 'Custom editor command has an unclosed quote.' };
  if (current.length > 0) tokens.push(current);
  if (tokens.length === 0) return { error: 'Custom editor command is empty.' };

  const lineStr = String(line ?? 1);
  let substitutedFile = false;
  const expanded = tokens.map((token) => {
    let next = token;
    if (next.includes('{file}')) {
      substitutedFile = true;
      next = next.replaceAll('{file}', absFilePath);
    }
    if (next.includes('{line}')) {
      next = next.replaceAll('{line}', lineStr);
    }
    return next;
  });

  if (!substitutedFile) {
    expanded.push(absFilePath);
  }

  return {
    command: expanded[0]!,
    args: expanded.slice(1),
  };
}

/**
 * Safely resolve a workspace-relative file path and verify it stays strictly
 * inside the workspace directory and points at an existing regular file.
 */
export function resolveSafeWorkspaceFile(
  workspacePath: string,
  relFilePath: string,
): { readonly filePath: string } | { readonly error: string } {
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

  // Re-check canonical realpath in case of symlinks escaping the workspace
  const canonicalFile = canonicalWorkspacePath(candidate);
  const canonicalRel = relative(root, canonicalFile);
  if (!canonicalRel || canonicalRel.startsWith('..') || isAbsolute(canonicalRel)) {
    return { error: 'File symlink escapes the workspace boundary.' };
  }

  return { filePath: canonicalFile };
}

export function resolveEditorLaunch(
  settings: StandaloneSettings,
  absFilePath: string,
  line?: number,
  envPath: string | undefined = process.env.PATH,
):
  | { readonly editorId: string; readonly command: string; readonly args: readonly string[] }
  | { readonly error: string } {
  const validLine =
    typeof line === 'number' && Number.isInteger(line) && line >= 1 ? line : undefined;

  if (settings.editor === 'custom') {
    const parsed = parseCustomEditorCommand(settings.customEditorCommand, absFilePath, validLine);
    if ('error' in parsed) return parsed;
    return { editorId: 'custom', command: parsed.command, args: parsed.args };
  }

  const detected = detectInstalledEditors(envPath);
  const systemLaunch = (): { editorId: string; command: string; args: readonly string[] } => {
    if (process.platform === 'darwin') {
      return { editorId: 'system', command: 'open', args: [absFilePath] };
    }
    if (process.platform === 'win32') {
      return { editorId: 'system', command: 'cmd', args: ['/c', 'start', '', absFilePath] };
    }
    return { editorId: 'system', command: 'xdg-open', args: [absFilePath] };
  };

  if (settings.editor === 'system') {
    return systemLaunch();
  }

  const pickSpec = (id: EditorPresetId): { spec: EditorSpec; detected: DetectedEditor } | null => {
    if (id === 'auto') {
      for (const spec of EDITOR_SPECS) {
        const match = detected.find((d) => d.id === spec.id && d.available);
        if (match) return { spec, detected: match };
      }
      return null;
    }
    const spec = EDITOR_SPECS.find((s) => s.id === id);
    const match = detected.find((d) => d.id === id);
    if (!spec || !match) return null;
    return { spec, detected: match };
  };

  const chosen = pickSpec(settings.editor);
  if (!chosen) {
    return settings.editor === 'auto'
      ? systemLaunch()
      : { error: `Editor "${settings.editor}" was not found on PATH.` };
  }

  if (!chosen.detected.available) {
    return {
      error: `${chosen.spec.label} (${chosen.spec.commands.join(' / ')}) was not found on PATH. Pick another editor in Settings.`,
    };
  }

  return {
    editorId: chosen.spec.id,
    command: chosen.detected.command,
    args: chosen.spec.buildArgs(absFilePath, validLine),
  };
}

export async function openFileInEditor(
  workspacePath: string,
  relFilePath: string,
  settings: StandaloneSettings,
  options: { readonly line?: number } = {},
): Promise<{ readonly opened: boolean; readonly editorId?: string; readonly error?: string }> {
  const safeFile = resolveSafeWorkspaceFile(workspacePath, relFilePath);
  if ('error' in safeFile) {
    return { opened: false, error: safeFile.error };
  }

  const launch = resolveEditorLaunch(settings, safeFile.filePath, options.line);
  if ('error' in launch) {
    return { opened: false, error: launch.error };
  }

  return new Promise((resolvePromise) => {
    try {
      const child = spawn(launch.command, [...launch.args], {
        cwd: canonicalWorkspacePath(workspacePath),
        detached: true,
        stdio: 'ignore',
      });
      let settled = false;
      child.once('error', (err) => {
        if (settled) return;
        settled = true;
        resolvePromise({
          opened: false,
          editorId: launch.editorId,
          error: `Failed to launch ${launch.command}: ${err.message}`,
        });
      });
      child.once('spawn', () => {
        if (settled) return;
        settled = true;
        child.unref();
        resolvePromise({ opened: true, editorId: launch.editorId });
      });
    } catch (err) {
      resolvePromise({
        opened: false,
        editorId: launch.editorId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}

/** Open a URL in the user's default desktop browser (best-effort, non-blocking). */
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
