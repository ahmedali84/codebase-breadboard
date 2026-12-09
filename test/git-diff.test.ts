import { afterEach, describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  computeGitDiff,
  computeGitDiffHunks,
  diffRangeLabel,
  listGitCommits,
  normalizeDiffRequest,
  parseGitLogZ,
  parseNameStatusZ,
  parseUnifiedHunks,
} from '../src/host/git-diff.js';

const gitAvailable = (() => {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function makeDirectory(prefix = 'breadboard-diff-'): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  temporaryDirectories.push(root);
  return root;
}

function runGit(root: string, args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf-8' });
}

function makeRepo(): string {
  const root = makeDirectory();
  runGit(root, ['init', '-q']);
  runGit(root, ['config', 'user.email', 'breadboard@example.com']);
  runGit(root, ['config', 'user.name', 'Breadboard Test']);
  runGit(root, ['config', 'commit.gpgsign', 'false']);
  return root;
}

function writeFile(root: string, relativePath: string, content: string): void {
  const absolute = join(root, relativePath);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, content);
}

function removeFile(root: string, relativePath: string): void {
  unlinkSync(join(root, relativePath));
}

function commit(root: string, message: string): void {
  runGit(root, ['add', '-A']);
  runGit(root, ['commit', '-q', '-m', message]);
}

function statusMap(
  entries: readonly { readonly path: string; readonly status: string }[],
): Record<string, string> {
  return Object.fromEntries(entries.map((entry) => [entry.path, entry.status]));
}

describe('diff request normalization', () => {
  test('defaults to HEAD against the working tree and trims revisions', () => {
    expect(normalizeDiffRequest(undefined, undefined)).toEqual({
      request: { base: 'HEAD', target: null },
    });
    expect(normalizeDiffRequest('  main  ', '  feature  ')).toEqual({
      request: { base: 'main', target: 'feature' },
    });
    expect(normalizeDiffRequest('', '')).toEqual({
      request: { base: 'HEAD', target: null },
    });
  });

  test('rejects option-like, control-character and non-string revisions', () => {
    expect(normalizeDiffRequest('--all', null)).toMatchObject({ error: expect.any(String) });
    expect(normalizeDiffRequest('HEAD\nrm', null)).toMatchObject({ error: expect.any(String) });
    expect(normalizeDiffRequest(7, null)).toMatchObject({ error: expect.any(String) });
    expect(normalizeDiffRequest('HEAD', 7)).toMatchObject({ error: expect.any(String) });
    expect(normalizeDiffRequest('x'.repeat(300), null)).toMatchObject({
      error: expect.any(String),
    });
  });

  test('labels ranges consistently and shortens full commit hashes', () => {
    const baseSha = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
    const targetSha = 'f9e8d7c6b5a4f9e8d7c6b5a4f9e8d7c6b5a4f9e8';
    expect(diffRangeLabel('HEAD', null)).toBe('HEAD → working tree');
    expect(diffRangeLabel('main', 'feature')).toBe('main..feature');
    expect(diffRangeLabel('HEAD~1', 'HEAD')).toBe('HEAD~1..HEAD');
    expect(diffRangeLabel(baseSha, null)).toBe('a1b2c3d → working tree');
    expect(diffRangeLabel(baseSha, targetSha)).toBe('a1b2c3d..f9e8d7c');
  });
});

describe('name-status parsing', () => {
  test('parses NUL records with spaces and normalizes safe paths', () => {
    expect(
      parseNameStatusZ('M\0src/a.ts\0A\0docs/new file.md\0D\0./old.ts\0T\0src/link\0'),
    ).toEqual([
      { path: 'src/a.ts', status: 'modified' },
      { path: 'docs/new file.md', status: 'added' },
      { path: 'old.ts', status: 'deleted' },
      { path: 'src/link', status: 'modified' },
    ]);
  });

  test('drops absolute, escaping and malformed records', () => {
    expect(parseNameStatusZ('M\0/abs/file.ts\0D\0../secret.ts\0M\0\0Q\0src/q.ts\0')).toEqual([]);
    expect(parseNameStatusZ('')).toEqual([]);
    expect(parseNameStatusZ('M\0src/trailing.ts\0A\0')).toEqual([
      { path: 'src/trailing.ts', status: 'modified' },
    ]);
  });

  test('splits rename records into a delete and an add', () => {
    expect(parseNameStatusZ('R100\0src/old.ts\0src/new.ts\0')).toEqual([
      { path: 'src/old.ts', status: 'deleted' },
      { path: 'src/new.ts', status: 'added' },
    ]);
  });
});

const gitTest = gitAvailable ? test : test.skip;

describe('worktree comparison', () => {
  gitTest('reports modified, deleted, staged-added and untracked files', async () => {
    const root = makeRepo();
    writeFile(root, '.gitignore', 'ignored.log\n');
    writeFile(root, 'src/a.ts', 'export const a = 1;\n');
    writeFile(root, 'src/b.ts', 'export const b = 2;\n');
    commit(root, 'base');

    writeFile(root, 'src/a.ts', 'export const a = 10;\n');
    removeFile(root, 'src/b.ts');
    writeFile(root, 'src/c.ts', 'export const c = 3;\n');
    writeFile(root, 'src/d.ts', 'export const d = 4;\n');
    runGit(root, ['add', 'src/d.ts']);
    writeFile(root, 'ignored.log', 'not tracked\n');

    const result = await computeGitDiff(root, { base: 'HEAD', target: null });

    expect(result.status).toBe('ready');
    expect(result.baseCommit).not.toBeNull();
    expect(result.targetCommit).toBeNull();
    expect(statusMap(result.entries)).toEqual({
      'src/a.ts': 'modified',
      'src/b.ts': 'deleted',
      'src/c.ts': 'added',
      'src/d.ts': 'added',
    });
  });

  gitTest('turns a rename into a delete plus an add', async () => {
    const root = makeRepo();
    writeFile(root, 'src/old.ts', 'export const old = 1;\n');
    commit(root, 'base');
    runGit(root, ['mv', 'src/old.ts', 'src/new.ts']);

    const result = await computeGitDiff(root, { base: 'HEAD', target: null });

    expect(result.status).toBe('ready');
    expect(statusMap(result.entries)).toEqual({
      'src/new.ts': 'added',
      'src/old.ts': 'deleted',
    });
  });

  gitTest('compares two commits', async () => {
    const root = makeRepo();
    writeFile(root, 'src/a.ts', 'export const a = 1;\n');
    writeFile(root, 'src/b.ts', 'export const b = 2;\n');
    commit(root, 'base');
    writeFile(root, 'src/a.ts', 'export const a = 10;\n');
    writeFile(root, 'src/c.ts', 'export const c = 3;\n');
    removeFile(root, 'src/b.ts');
    commit(root, 'second');

    const result = await computeGitDiff(root, { base: 'HEAD~1', target: 'HEAD' });

    expect(result.status).toBe('ready');
    expect(result.baseCommit).not.toBeNull();
    expect(result.targetCommit).not.toBeNull();
    expect(statusMap(result.entries)).toEqual({
      'src/a.ts': 'modified',
      'src/b.ts': 'deleted',
      'src/c.ts': 'added',
    });
  });

  gitTest('treats every file as added in a repository with no commits', async () => {
    const root = makeRepo();
    writeFile(root, 'src/a.ts', 'export const a = 1;\n');
    writeFile(root, 'src/new.ts', 'export const n = 1;\n');

    const result = await computeGitDiff(root, { base: 'HEAD', target: null });

    expect(result.status).toBe('ready');
    expect(result.baseCommit).toBeNull();
    expect(statusMap(result.entries)).toEqual({
      'src/a.ts': 'added',
      'src/new.ts': 'added',
    });
  });

  gitTest('returns a structured error for an unknown revision', async () => {
    const root = makeRepo();
    writeFile(root, 'src/a.ts', 'export const a = 1;\n');
    commit(root, 'base');

    const result = await computeGitDiff(root, { base: 'does-not-exist', target: null });

    expect(result.status).toBe('error');
    expect(result.entries).toEqual([]);
    expect(result.error).toContain('does-not-exist');
  });

  gitTest('caps the change list and reports truncation', async () => {
    const root = makeRepo();
    writeFile(root, 'src/base.ts', 'export const base = 1;\n');
    commit(root, 'base');
    writeFile(root, 'src/a.ts', 'export const a = 1;\n');
    writeFile(root, 'src/b.ts', 'export const b = 1;\n');
    writeFile(root, 'src/c.ts', 'export const c = 1;\n');

    const result = await computeGitDiff(root, { base: 'HEAD', target: null }, { maxFiles: 2 });

    expect(result.entries).toHaveLength(2);
    expect(result.truncated).toBe(true);
  });

  gitTest('limits a subdirectory workspace to its own paths', async () => {
    const root = makeRepo();
    writeFile(root, 'src/a.ts', 'export const a = 1;\n');
    writeFile(root, 'outside/b.ts', 'export const b = 1;\n');
    commit(root, 'base');
    writeFile(root, 'src/a.ts', 'export const a = 2;\n');
    writeFile(root, 'outside/b.ts', 'export const b = 2;\n');

    const result = await computeGitDiff(join(root, 'src'), { base: 'HEAD', target: null });

    expect(result.status).toBe('ready');
    expect(statusMap(result.entries)).toEqual({ 'a.ts': 'modified' });

    const hunks = await computeGitDiffHunks(join(root, 'src'), result.baseCommit!, null, ['a.ts']);
    expect(hunks.get('a.ts')).toEqual([
      { oldStart: 1, oldCount: 1, newStart: 1, newCount: 1, removedLines: ['export const a = 1;'] },
    ]);
  });
});

describe('unified hunk parsing', () => {
  test('parses insertions, replacements, pure deletions, and ignores diff-like content lines', () => {
    const diffOutput = [
      'diff --git a/src/demo.ts b/src/demo.ts',
      'index 1111111..2222222 100644',
      '--- a/src/demo.ts',
      '+++ b/src/demo.ts',
      '@@ -3,0 +4,3 @@',
      '+++ b/fake-path.ts',
      '+@@ -99,9 +99,9 @@',
      '+export function added() {}',
      '@@ -10 +13 @@',
      '-const x = 1;',
      '+const x = 2;',
      '@@ -20,2 +22,0 @@',
      '-removed1();',
      '-removed2();',
      'diff --git "a/src/quote \\"file\\".ts" "b/src/quote \\"file\\".ts"',
      '--- "a/src/quote \\"file\\".ts"',
      '+++ "b/src/quote \\"file\\".ts"',
      '@@ -1,0 +1 @@',
      '+// header',
      '',
    ].join('\n');

    const parsed = parseUnifiedHunks(diffOutput);
    expect(parsed.get('src/demo.ts')).toEqual([
      { oldStart: 3, oldCount: 0, newStart: 4, newCount: 3, removedLines: [] },
      { oldStart: 10, oldCount: 1, newStart: 13, newCount: 1, removedLines: ['const x = 1;'] },
      {
        oldStart: 20,
        oldCount: 2,
        newStart: 22,
        newCount: 0,
        removedLines: ['removed1();', 'removed2();'],
      },
    ]);
    expect(parsed.has('fake-path.ts')).toBe(false);
    expect(parsed.get('src/quote "file".ts')).toEqual([
      { oldStart: 1, oldCount: 0, newStart: 1, newCount: 1, removedLines: [] },
    ]);
  });

  gitTest('computes exact zero-context hunks for working tree and commit ranges', async () => {
    const root = makeRepo();
    writeFile(
      root,
      'src/a.ts',
      [
        'export function one() {',
        '  return 1;',
        '}',
        '',
        'export function two() {',
        '  const x = 2;',
        '  return x;',
        '}',
        '',
      ].join('\n'),
    );
    commit(root, 'base');

    writeFile(
      root,
      'src/a.ts',
      [
        'export function one() {',
        '  return 10;',
        '}',
        '',
        'export function two() {',
        '  const x = 2;',
        '  return x;',
        '}',
        '',
        'export function three() {',
        '  return 3;',
        '}',
        '',
      ].join('\n'),
    );

    const worktreeDiff = await computeGitDiff(root, { base: 'HEAD', target: null });
    const worktreeHunks = await computeGitDiffHunks(
      root,
      worktreeDiff.baseCommit!,
      null,
      ['src/a.ts'],
    );
    expect(worktreeHunks.get('src/a.ts')).toEqual([
      { oldStart: 2, oldCount: 1, newStart: 2, newCount: 1, removedLines: ['  return 1;'] },
      { oldStart: 8, oldCount: 0, newStart: 9, newCount: 4, removedLines: [] },
    ]);

    commit(root, 'second');
    const rangeDiff = await computeGitDiff(root, { base: 'HEAD~1', target: 'HEAD' });
    const rangeHunks = await computeGitDiffHunks(
      root,
      rangeDiff.baseCommit!,
      rangeDiff.targetCommit,
      ['src/a.ts'],
    );
    expect(rangeHunks.get('src/a.ts')).toEqual(worktreeHunks.get('src/a.ts'));
  });
});

describe('first-parent commit log', () => {
  test('parses NUL-separated commit records and sanitizes subjects', () => {
    const head = '1111111111111111111111111111111111111111';
    const prev = '2222222222222222222222222222222222222222';
    const parsed = parseGitLogZ(
      `${head}\x1f1111111\x1fAdd range picker\0${prev}\x1f\x1f  \n\0invalid-record\0`,
      head,
    );

    expect(parsed).toEqual([
      { sha: head, shortSha: '1111111', subject: 'Add range picker', isHead: true },
      { sha: prev, shortSha: '2222222', subject: '', isHead: false },
    ]);
  });

  gitTest('lists first-parent commits newest-first and reports truncation', async () => {
    const root = makeRepo();
    writeFile(root, 'src/a.ts', 'export const a = 1;\n');
    commit(root, 'Initial commit');
    writeFile(root, 'src/a.ts', 'export const a = 2;\n');
    commit(root, 'Second commit');
    writeFile(root, 'src/a.ts', 'export const a = 3;\n');
    commit(root, 'Third commit');

    const full = await listGitCommits(root);
    expect(full.isGitRepo).toBe(true);
    expect(full.error).toBeNull();
    expect(full.truncated).toBe(false);
    expect(full.commits.map((entry) => entry.subject)).toEqual([
      'Third commit',
      'Second commit',
      'Initial commit',
    ]);
    expect(full.commits[0]?.isHead).toBe(true);
    expect(full.commits[1]?.isHead).toBe(false);
    expect(full.headCommit).toBe(full.commits[0]?.sha);

    const capped = await listGitCommits(root, { limit: 2 });
    expect(capped.truncated).toBe(true);
    expect(capped.commits.map((entry) => entry.subject)).toEqual([
      'Third commit',
      'Second commit',
    ]);
  });

  gitTest('follows --first-parent across merge commits', async () => {
    const root = makeRepo();
    writeFile(root, 'src/main.ts', 'export const m = 1;\n');
    commit(root, 'Main base');

    runGit(root, ['checkout', '-q', '-b', 'side']);
    writeFile(root, 'src/side.ts', 'export const s = 1;\n');
    commit(root, 'Side commit');

    runGit(root, ['checkout', '-q', '-']);
    writeFile(root, 'src/main.ts', 'export const m = 2;\n');
    commit(root, 'Main advance');

    runGit(root, ['merge', '-q', '--no-ff', 'side', '-m', 'Merge side']);

    const log = await listGitCommits(root);
    expect(log.commits.map((entry) => entry.subject)).toEqual([
      'Merge side',
      'Main advance',
      'Main base',
    ]);
  });

  gitTest('handles unborn HEAD and non-git directories cleanly', async () => {
    const emptyRepo = makeRepo();
    const unborn = await listGitCommits(emptyRepo);
    expect(unborn).toEqual({
      workspacePath: emptyRepo,
      isGitRepo: true,
      headCommit: null,
      commits: [],
      truncated: false,
      error: null,
    });

    const plainDir = makeDirectory('breadboard-nongit-');
    const nonGit = await listGitCommits(plainDir);
    expect(nonGit).toEqual({
      workspacePath: plainDir,
      isGitRepo: false,
      headCommit: null,
      commits: [],
      truncated: false,
      error: null,
    });
  });
});
