import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildSystemOpenCommand,
  InvalidWorkspaceFileError,
  resolveWorkspaceFile,
} from '../src/host/open-file.js';

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function makeDirectory(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  temporaryDirectories.push(root);
  return root;
}

function makeWorkspace(): string {
  const root = makeDirectory('breadboard-open-');
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 1;\n');
  return root;
}

describe('resolveWorkspaceFile', () => {
  test('resolves a real file inside the workspace', () => {
    const root = makeWorkspace();
    expect(resolveWorkspaceFile(root, 'src/a.ts')).toBe(join(root, 'src', 'a.ts'));
  });

  test('rejects missing files and directories', () => {
    const root = makeWorkspace();
    expect(() => resolveWorkspaceFile(root, 'src/missing.ts')).toThrow(InvalidWorkspaceFileError);
    expect(() => resolveWorkspaceFile(root, 'src')).toThrow(InvalidWorkspaceFileError);
    expect(() => resolveWorkspaceFile(root, '')).toThrow(InvalidWorkspaceFileError);
  });

  test('rejects escapes and absolute paths outside the workspace', () => {
    const root = makeWorkspace();
    const outsideRoot = makeDirectory('breadboard-outside-');
    const outsideFile = join(outsideRoot, 'outside.ts');
    writeFileSync(outsideFile, 'export const outside = 1;\n');

    expect(() => resolveWorkspaceFile(root, '../outside.ts')).toThrow(InvalidWorkspaceFileError);
    expect(() => resolveWorkspaceFile(root, outsideFile)).toThrow(InvalidWorkspaceFileError);
  });

  test('rejects a symlink that escapes the workspace', () => {
    const root = makeWorkspace();
    const outsideRoot = makeDirectory('breadboard-symlink-outside-');
    const outsideFile = join(outsideRoot, 'outside.ts');
    writeFileSync(outsideFile, 'export const outside = 1;\n');

    try {
      symlinkSync(outsideFile, join(root, 'src', 'escape.ts'));
    } catch {
      return; // Symlinks may be unavailable on the host; the containment test above still covers paths.
    }
    expect(() => resolveWorkspaceFile(root, 'src/escape.ts')).toThrow(InvalidWorkspaceFileError);
  });

  test('rejects a workspace path that is not a directory', () => {
    const root = makeWorkspace();
    expect(() => resolveWorkspaceFile(join(root, 'src', 'a.ts'), 'a.ts')).toThrow(
      InvalidWorkspaceFileError,
    );
  });
});

describe('buildSystemOpenCommand', () => {
  const target = '/tmp/workspace/src/a.ts';

  test('uses the platform launcher', () => {
    expect(buildSystemOpenCommand(target, 'linux')).toEqual({ command: 'xdg-open', args: [target] });
    expect(buildSystemOpenCommand(target, 'darwin')).toEqual({ command: 'open', args: [target] });
    expect(buildSystemOpenCommand(target, 'win32')).toEqual({
      command: 'cmd',
      args: ['/c', 'start', '', target],
    });
  });
});
