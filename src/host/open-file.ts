import { spawn } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

/** A caller-supplied path that is empty, missing, or outside the workspace. */
export class InvalidWorkspaceFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidWorkspaceFileError';
  }
}

/**
 * Resolve a pin's workspace-relative file path to a real path on the host.
 *
 * The realpath check rejects symlinks that escape the workspace, and the final
 * `isFile` check keeps directories and sockets out of the system opener.
 */
export function resolveWorkspaceFile(workspacePath: string, filePath: string): string {
  if (!filePath || filePath.includes('\0')) {
    throw new InvalidWorkspaceFileError('A file path is required');
  }

  let workspace: string;
  try {
    workspace = realpathSync(workspacePath);
  } catch {
    throw new InvalidWorkspaceFileError(`Workspace does not exist: ${workspacePath}`);
  }
  if (!statSync(workspace).isDirectory()) {
    throw new InvalidWorkspaceFileError(`Workspace is not a directory: ${workspacePath}`);
  }

  let target: string;
  try {
    target = realpathSync(resolve(workspace, filePath));
  } catch {
    throw new InvalidWorkspaceFileError(`File does not exist: ${filePath}`);
  }

  const inside = relative(workspace, target);
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) {
    throw new InvalidWorkspaceFileError(`File is outside the workspace: ${filePath}`);
  }
  if (!statSync(target).isFile()) {
    throw new InvalidWorkspaceFileError(`Path is not a file: ${filePath}`);
  }
  return target;
}

export interface SystemOpenCommand {
  readonly command: string;
  readonly args: readonly string[];
}

/** The platform launcher for one already-validated absolute path. */
export function buildSystemOpenCommand(
  target: string,
  platform: string = process.platform,
): SystemOpenCommand {
  if (platform === 'darwin') return { command: 'open', args: [target] };
  if (platform === 'win32') return { command: 'cmd', args: ['/c', 'start', '', target] };
  return { command: 'xdg-open', args: [target] };
}

export interface OpenInSystemEditorResult {
  readonly opened: true;
  readonly path: string;
}

/**
 * Open one workspace file with the host desktop's default application.
 *
 * Resolution is detached and unref'd so the DSH host is not tied to the
 * application's lifetime. Only a failed spawn (for example a missing
 * `xdg-open`) is reported; the application's own exit code is not.
 */
export function openInSystemEditor(
  workspacePath: string,
  filePath: string,
): Promise<OpenInSystemEditorResult> {
  const target = resolveWorkspaceFile(workspacePath, filePath);
  const { command, args } = buildSystemOpenCommand(target);

  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    const child = spawn(command, [...args], { detached: true, stdio: 'ignore' });

    child.once('error', (error) => {
      if (settled) return;
      settled = true;
      rejectPromise(new Error(`Could not launch ${command}: ${error.message}`));
    });

    child.once('spawn', () => {
      if (settled) return;
      settled = true;
      child.unref();
      resolvePromise({ opened: true, path: target });
    });
  });
}
