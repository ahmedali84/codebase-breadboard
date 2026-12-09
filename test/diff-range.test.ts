import { describe, expect, test } from 'bun:test';
import type { GitCommitSummary } from '../src/shared/types.js';
import {
  WORKTREE_OPTION_ID,
  baseCommitOptions,
  describeCommitRangeSpan,
  filterCommitOptions,
  reconcileCustomRange,
  resolveCommitSha,
  selectCustomBase,
  selectCustomTarget,
  targetCommitOptions,
} from '../src/client/diff-range.js';

const COMMITS: readonly GitCommitSummary[] = [
  {
    sha: 'aaaaaaa111111111111111111111111111111111',
    shortSha: 'aaaaaaa',
    subject: 'Polish focus bar',
    isHead: true,
  },
  {
    sha: 'bbbbbbb222222222222222222222222222222222',
    shortSha: 'bbbbbbb',
    subject: 'Add symbol wires',
    isHead: false,
  },
  {
    sha: 'ccccccc333333333333333333333333333333333',
    shortSha: 'ccccccc',
    subject: 'Refactor rails',
    isHead: false,
  },
  {
    sha: 'ddddddd444444444444444444444444444444444',
    shortSha: 'ddddddd',
    subject: '',
    isHead: false,
  },
];

describe('custom diff range options', () => {
  test('lists all commits for base with a fallback for empty subjects', () => {
    const options = baseCommitOptions(COMMITS);
    expect(options.map((entry) => [entry.shortSha, entry.label, entry.isHead])).toEqual([
      ['aaaaaaa', 'Polish focus bar', true],
      ['bbbbbbb', 'Add symbol wires', false],
      ['ccccccc', 'Refactor rails', false],
      ['ddddddd', '(no commit message)', false],
    ]);
  });

  test('restricts target options strictly to working tree and succeeding commits', () => {
    expect(targetCommitOptions(COMMITS, null)).toEqual([]);
    expect(targetCommitOptions(COMMITS, 'unknown')).toEqual([]);

    expect(targetCommitOptions(COMMITS, COMMITS[0]!.sha).map((entry) => entry.id)).toEqual([
      WORKTREE_OPTION_ID,
    ]);

    expect(targetCommitOptions(COMMITS, COMMITS[2]!.sha).map((entry) => entry.id)).toEqual([
      WORKTREE_OPTION_ID,
      COMMITS[0]!.sha,
      COMMITS[1]!.sha,
    ]);
  });
});

describe('revision resolution and reconciliation', () => {
  test('resolves symbolic refs, SHAs, and prefers explicit revision over stale resolvedCommit', () => {
    expect(resolveCommitSha(COMMITS, 'HEAD')).toBe(COMMITS[0]!.sha);
    expect(resolveCommitSha(COMMITS, 'HEAD^')).toBe(COMMITS[1]!.sha);
    expect(resolveCommitSha(COMMITS, 'HEAD~2')).toBe(COMMITS[2]!.sha);
    expect(resolveCommitSha(COMMITS, 'HEAD~99')).toBeNull();
    expect(resolveCommitSha(COMMITS, 'bbbbbbb')).toBe(COMMITS[1]!.sha);
    // Explicit SHA wins over a stale resolvedCommit from a previous response.
    expect(resolveCommitSha(COMMITS, COMMITS[0]!.sha, COMMITS[2]!.sha)).toBe(COMMITS[0]!.sha);
    // Branch ref falls back to resolvedCommit when present in the log.
    expect(resolveCommitSha(COMMITS, 'main', COMMITS[2]!.sha)).toBe(COMMITS[2]!.sha);
  });

  test('reconciles presets and resets invalid or inverted ranges cleanly', () => {
    expect(reconcileCustomRange(COMMITS, 'HEAD', null)).toEqual({
      base: COMMITS[0]!.sha,
      target: null,
    });
    expect(reconcileCustomRange(COMMITS, 'HEAD~1', 'HEAD')).toEqual({
      base: COMMITS[1]!.sha,
      target: COMMITS[0]!.sha,
    });
    // Single-commit repo coming from Last commit falls back to HEAD -> working tree.
    expect(reconcileCustomRange([COMMITS[0]!], 'HEAD~1', 'HEAD')).toEqual({
      base: COMMITS[0]!.sha,
      target: null,
    });
    // Inverted or same-commit target resets to working tree.
    expect(reconcileCustomRange(COMMITS, COMMITS[0]!.sha, COMMITS[2]!.sha)).toEqual({
      base: COMMITS[0]!.sha,
      target: null,
    });
    expect(reconcileCustomRange(COMMITS, COMMITS[1]!.sha, COMMITS[1]!.sha)).toEqual({
      base: COMMITS[1]!.sha,
      target: null,
    });
    // Missing base (e.g. after rebase) resets to HEAD -> working tree.
    expect(reconcileCustomRange(COMMITS, 'deadbeef', COMMITS[0]!.sha)).toEqual({
      base: COMMITS[0]!.sha,
      target: null,
    });
    // Unborn repo returns null/null.
    expect(reconcileCustomRange([], 'HEAD', null)).toEqual({ base: null, target: null });
  });
});

describe('one-direction range transitions', () => {
  test('selectCustomBase keeps strictly newer target and resets equal/older target to worktree', () => {
    // Working tree stays working tree.
    expect(selectCustomBase(COMMITS, COMMITS[2]!.sha, null)).toEqual({
      base: COMMITS[2]!.sha,
      target: null,
    });
    // Moving base while target remains strictly newer keeps target.
    expect(selectCustomBase(COMMITS, COMMITS[3]!.sha, COMMITS[1]!.sha)).toEqual({
      base: COMMITS[3]!.sha,
      target: COMMITS[1]!.sha,
    });
    expect(selectCustomBase(COMMITS, COMMITS[2]!.sha, COMMITS[1]!.sha)).toEqual({
      base: COMMITS[2]!.sha,
      target: COMMITS[1]!.sha,
    });
    // Moving base to equal or newer than target resets target to working tree.
    expect(selectCustomBase(COMMITS, COMMITS[1]!.sha, COMMITS[1]!.sha)).toEqual({
      base: COMMITS[1]!.sha,
      target: null,
    });
    expect(selectCustomBase(COMMITS, COMMITS[0]!.sha, COMMITS[1]!.sha)).toEqual({
      base: COMMITS[0]!.sha,
      target: null,
    });
  });

  test('selectCustomTarget accepts only working tree or commits strictly newer than base', () => {
    expect(selectCustomTarget(COMMITS, null, null)).toEqual({ valid: false, target: null });
    expect(selectCustomTarget(COMMITS, COMMITS[2]!.sha, null)).toEqual({
      valid: true,
      target: null,
    });
    expect(selectCustomTarget(COMMITS, COMMITS[2]!.sha, COMMITS[0]!.sha)).toEqual({
      valid: true,
      target: COMMITS[0]!.sha,
    });
    expect(selectCustomTarget(COMMITS, COMMITS[2]!.sha, COMMITS[2]!.sha)).toEqual({
      valid: false,
      target: null,
    });
    expect(selectCustomTarget(COMMITS, COMMITS[2]!.sha, COMMITS[3]!.sha)).toEqual({
      valid: false,
      target: null,
    });
  });
});

describe('search filtering and span labels', () => {
  test('filters by commit title, SHA, HEAD, working tree, and multi-token queries', () => {
    const options = targetCommitOptions(COMMITS, COMMITS[3]!.sha);
    expect(filterCommitOptions(options, '').length).toBe(4);
    expect(filterCommitOptions(options, 'wires').map((entry) => entry.shortSha)).toEqual([
      'bbbbbbb',
    ]);
    expect(filterCommitOptions(options, 'ccccc').map((entry) => entry.shortSha)).toEqual([
      'ccccccc',
    ]);
    expect(filterCommitOptions(options, 'HEAD').map((entry) => entry.shortSha)).toEqual([
      'aaaaaaa',
    ]);
    expect(filterCommitOptions(options, 'worktree').map((entry) => entry.id)).toEqual([
      WORKTREE_OPTION_ID,
    ]);
    expect(filterCommitOptions(options, 'focus aaaa').map((entry) => entry.shortSha)).toEqual([
      'aaaaaaa',
    ]);
    expect(filterCommitOptions(options, 'focus bbbb')).toEqual([]);
  });

  test('describes the span between base and target', () => {
    expect(describeCommitRangeSpan(COMMITS, COMMITS[0]!.sha, null)).toBe('worktree');
    expect(describeCommitRangeSpan(COMMITS, COMMITS[1]!.sha, null)).toBe('1 commit + worktree');
    expect(describeCommitRangeSpan(COMMITS, COMMITS[3]!.sha, null)).toBe('3 commits + worktree');
    expect(describeCommitRangeSpan(COMMITS, COMMITS[2]!.sha, COMMITS[1]!.sha)).toBe('1 commit');
    expect(describeCommitRangeSpan(COMMITS, COMMITS[3]!.sha, COMMITS[1]!.sha)).toBe('2 commits');
    expect(describeCommitRangeSpan(COMMITS, COMMITS[1]!.sha, COMMITS[2]!.sha)).toBeNull();
  });
});
