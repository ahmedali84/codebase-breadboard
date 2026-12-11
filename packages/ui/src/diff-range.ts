import type { GitCommitSummary } from '@breadboard/core/shared';

/** Stable option id representing the working tree target (`null` revision). */
export const WORKTREE_OPTION_ID = '';

export interface CommitOption {
  /** Commit SHA, or `WORKTREE_OPTION_ID` for the working tree. */
  readonly id: string;
  /** Commit SHA sent to Git, or `null` for the working tree. */
  readonly revision: string | null;
  readonly shortSha: string | null;
  readonly label: string;
  readonly isHead: boolean;
  readonly isWorktree: boolean;
}

export interface CustomDiffRange {
  readonly base: string | null;
  readonly target: string | null;
}

const HEAD_TILDE_RE = /^HEAD~(\d+)$/;
const HEX_PREFIX_RE = /^[0-9a-f]{7,64}$/i;

export const WORKTREE_OPTION: CommitOption = {
  id: WORKTREE_OPTION_ID,
  revision: null,
  shortSha: null,
  label: 'Working tree',
  isHead: false,
  isWorktree: true,
};

export function commitDisplayTitle(subject: string): string {
  const trimmed = subject.trim();
  return trimmed || '(no commit message)';
}

function toCommitOption(commit: GitCommitSummary): CommitOption {
  return {
    id: commit.sha,
    revision: commit.sha,
    shortSha: commit.shortSha,
    label: commitDisplayTitle(commit.subject),
    isHead: commit.isHead,
    isWorktree: false,
  };
}

/** All first-parent commits available as the `<older>` base revision. */
export function baseCommitOptions(commits: readonly GitCommitSummary[]): CommitOption[] {
  return commits.map(toCommitOption);
}

/**
 * Succeeding revisions strictly newer than `baseSha`, always beginning with
 * `Working tree`. Returns an empty list when no valid base is assigned.
 */
export function targetCommitOptions(
  commits: readonly GitCommitSummary[],
  baseSha: string | null,
): CommitOption[] {
  if (!baseSha) return [];
  const baseIndex = commits.findIndex((commit) => commit.sha === baseSha);
  if (baseIndex < 0) return [];

  const options: CommitOption[] = [WORKTREE_OPTION];
  for (let index = 0; index < baseIndex; index += 1) {
    options.push(toCommitOption(commits[index]!));
  }
  return options;
}

/**
 * Map a symbolic or concrete Git revision (`HEAD`, `HEAD~1`, short/full SHA)
 * to a commit SHA present in the first-parent commit list.
 */
export function resolveCommitSha(
  commits: readonly GitCommitSummary[],
  revision: string | null | undefined,
  resolvedCommit?: string | null,
): string | null {
  if (commits.length === 0) return null;

  const trimmed = typeof revision === 'string' ? revision.trim() : '';
  if (trimmed) {
    const exact = commits.find((commit) => commit.sha === trimmed);
    if (exact) return exact.sha;

    if (trimmed === 'HEAD') return commits[0]!.sha;
    if (trimmed === 'HEAD^') return commits[1]?.sha ?? null;

    const tilde = HEAD_TILDE_RE.exec(trimmed);
    if (tilde) {
      const offset = Number(tilde[1]);
      return Number.isInteger(offset) && offset >= 0 && offset < commits.length
        ? commits[offset]!.sha
        : null;
    }

    if (HEX_PREFIX_RE.test(trimmed)) {
      const lower = trimmed.toLowerCase();
      const matches = commits.filter((commit) => commit.sha.toLowerCase().startsWith(lower));
      if (matches.length === 1) return matches[0]!.sha;
    }
  }

  if (resolvedCommit) {
    const matchedResolved = commits.find((commit) => commit.sha === resolvedCommit);
    if (matchedResolved) return matchedResolved.sha;
  }

  return null;
}

/**
 * Reconcile a `(base, target)` pair against the loaded first-parent log,
 * enforcing `older -> newer` (where `target === null` is the working tree).
 */
export function reconcileCustomRange(
  commits: readonly GitCommitSummary[],
  currentBase: string | null | undefined,
  currentTarget: string | null | undefined,
  resolvedBaseCommit?: string | null,
  resolvedTargetCommit?: string | null,
): CustomDiffRange {
  if (commits.length === 0) {
    return { base: null, target: null };
  }

  const baseSha = resolveCommitSha(commits, currentBase, resolvedBaseCommit) ?? commits[0]!.sha;
  const baseIndex = commits.findIndex((commit) => commit.sha === baseSha);
  if (baseIndex < 0) {
    return { base: commits[0]!.sha, target: null };
  }

  if (!currentTarget) {
    return { base: baseSha, target: null };
  }

  const targetSha = resolveCommitSha(commits, currentTarget, resolvedTargetCommit);
  if (!targetSha) {
    return { base: baseSha, target: null };
  }

  const targetIndex = commits.findIndex((commit) => commit.sha === targetSha);
  if (targetIndex >= 0 && targetIndex < baseIndex) {
    return { base: baseSha, target: targetSha };
  }

  return { base: baseSha, target: null };
}

/**
 * Update the `<older>` base commit, keeping the current target only if it
 * remains strictly newer (including the working tree); otherwise reset target
 * to the working tree (`null`).
 */
export function selectCustomBase(
  commits: readonly GitCommitSummary[],
  nextBaseSha: string,
  currentTargetSha: string | null,
): CustomDiffRange {
  const baseIndex = commits.findIndex((commit) => commit.sha === nextBaseSha);
  if (baseIndex < 0) {
    return { base: null, target: null };
  }
  if (currentTargetSha === null) {
    return { base: nextBaseSha, target: null };
  }
  const targetIndex = commits.findIndex((commit) => commit.sha === currentTargetSha);
  if (targetIndex >= 0 && targetIndex < baseIndex) {
    return { base: nextBaseSha, target: currentTargetSha };
  }
  return { base: nextBaseSha, target: null };
}

/**
 * Validate a `<newer>` target pick against the currently selected `<older>` base.
 */
export function selectCustomTarget(
  commits: readonly GitCommitSummary[],
  currentBaseSha: string | null,
  nextTargetSha: string | null,
): { readonly valid: boolean; readonly target: string | null } {
  if (!currentBaseSha) return { valid: false, target: null };
  const baseIndex = commits.findIndex((commit) => commit.sha === currentBaseSha);
  if (baseIndex < 0) return { valid: false, target: null };

  if (nextTargetSha === null) {
    return { valid: true, target: null };
  }
  const targetIndex = commits.findIndex((commit) => commit.sha === nextTargetSha);
  if (targetIndex >= 0 && targetIndex < baseIndex) {
    return { valid: true, target: nextTargetSha };
  }
  return { valid: false, target: null };
}

/**
 * Case-insensitive multi-token filter matching commit titles, SHAs, `HEAD`,
 * and `Working tree`.
 */
export function filterCommitOptions(
  options: readonly CommitOption[],
  query: string,
): CommitOption[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...options];
  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [...options];

  return options.filter((option) => {
    const haystack = [
      option.label,
      option.shortSha ?? '',
      option.revision ?? '',
      option.isHead ? 'head' : '',
      option.isWorktree ? 'working tree worktree uncommitted' : '',
    ]
      .join(' ')
      .toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}

/** Compact summary of the span between `baseSha` and `targetSha`. */
export function describeCommitRangeSpan(
  commits: readonly GitCommitSummary[],
  baseSha: string | null,
  targetSha: string | null,
): string | null {
  if (!baseSha) return null;
  const baseIndex = commits.findIndex((commit) => commit.sha === baseSha);
  if (baseIndex < 0) return null;

  if (targetSha === null) {
    if (baseIndex === 0) return 'worktree';
    return `${baseIndex} ${baseIndex === 1 ? 'commit' : 'commits'} + worktree`;
  }

  const targetIndex = commits.findIndex((commit) => commit.sha === targetSha);
  if (targetIndex < 0 || targetIndex >= baseIndex) return null;
  const count = baseIndex - targetIndex;
  return `${count} ${count === 1 ? 'commit' : 'commits'}`;
}

export function findCommitBySha(
  commits: readonly GitCommitSummary[] | undefined,
  sha: string | null | undefined,
): GitCommitSummary | null {
  if (!commits || !sha) return null;
  return commits.find((commit) => commit.sha === sha) ?? null;
}
