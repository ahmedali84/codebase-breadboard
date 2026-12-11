import React from 'react';
import type { BreadboardDiffInfo, GitCommitSummary } from '@breadboard/core/shared';
import { CommitCombobox } from './CommitCombobox.js';
import {
  WORKTREE_OPTION_ID,
  baseCommitOptions,
  describeCommitRangeSpan,
  resolveCommitSha,
  targetCommitOptions,
} from './diff-range.js';

export type DiffPreset = 'worktree' | 'lastCommit' | 'custom';

export interface DiffBarProps {
  readonly diff: BreadboardDiffInfo | null;
  readonly preset: DiffPreset;
  readonly diffBase: string;
  readonly diffTarget: string | null;
  readonly commits: readonly GitCommitSummary[];
  readonly commitsTruncated: boolean;
  readonly commitsLoading: boolean;
  readonly commitsError: string | null;
  readonly onPresetChange: (preset: DiffPreset) => void;
  readonly onBaseCommitChange: (sha: string) => void;
  readonly onTargetCommitChange: (sha: string | null) => void;
  readonly onRetryCommits: () => void;
}

const PRESETS: readonly { value: DiffPreset; label: string }[] = [
  { value: 'worktree', label: 'Working tree' },
  { value: 'lastCommit', label: 'Last commit' },
  { value: 'custom', label: 'Custom range…' },
];

/**
 * Comparison-range controls for a Diff graph.
 *
 * Presets cover the common cases on a single slim row; Custom expands two
 * searchable commit comboboxes locked to `older → newer`, where Target lists
 * only `Working tree` and commits strictly newer than Base.
 */
export function DiffBar({
  diff,
  preset,
  diffBase,
  diffTarget,
  commits,
  commitsTruncated,
  commitsLoading,
  commitsError,
  onPresetChange,
  onBaseCommitChange,
  onTargetCommitChange,
  onRetryCommits,
}: DiffBarProps) {
  const baseOptions = React.useMemo(() => baseCommitOptions(commits), [commits]);

  const matchingBaseCommit = diff?.base === diffBase ? diff.baseCommit : null;
  const matchingTargetCommit = diff?.target === diffTarget ? diff.targetCommit : null;

  const resolvedBaseSha = React.useMemo(
    () => resolveCommitSha(commits, diffBase, matchingBaseCommit),
    [commits, diffBase, matchingBaseCommit],
  );
  const resolvedTargetSha = React.useMemo(
    () =>
      diffTarget === null
        ? null
        : resolveCommitSha(commits, diffTarget, matchingTargetCommit),
    [commits, diffTarget, matchingTargetCommit],
  );

  const targetOptions = React.useMemo(
    () => targetCommitOptions(commits, resolvedBaseSha),
    [commits, resolvedBaseSha],
  );

  const selectedTargetId = React.useMemo(() => {
    if (!resolvedBaseSha) return null;
    if (diffTarget === null) return WORKTREE_OPTION_ID;
    if (resolvedTargetSha && targetOptions.some((option) => option.id === resolvedTargetSha)) {
      return resolvedTargetSha;
    }
    return WORKTREE_OPTION_ID;
  }, [resolvedBaseSha, diffTarget, resolvedTargetSha, targetOptions]);

  const spanLabel = React.useMemo(
    () =>
      preset === 'custom'
        ? describeCommitRangeSpan(
            commits,
            resolvedBaseSha,
            selectedTargetId === WORKTREE_OPTION_ID ? null : selectedTargetId,
          )
        : null,
    [preset, commits, resolvedBaseSha, selectedTargetId],
  );

  const hasCommits = commits.length > 0;
  const baseDisabled = !hasCommits;
  const targetDisabled = !hasCommits || resolvedBaseSha === null;
  const basePlaceholder = commitsLoading
    ? 'Loading commits…'
    : !hasCommits
      ? 'No commits yet'
      : 'Select older commit…';
  const targetPlaceholder = commitsLoading
    ? 'Loading commits…'
    : !hasCommits
      ? 'No commits yet'
      : resolvedBaseSha === null
        ? 'Select base commit first'
        : 'Select newer commit…';
  const truncatedFooter = commitsTruncated
    ? `Showing latest ${commits.length} first-parent commits`
    : null;

  return (
    <div className="bb-diffbar" role="group" aria-label="Diff comparison range">
      <div className="bb-diffbar-head">
        <span className="bb-diffbar-label">Compare</span>
        <select
          className="bb-select"
          value={preset}
          aria-label="Comparison range"
          onChange={(event) => {
            const next = event.target.value;
            if (next === 'worktree' || next === 'lastCommit' || next === 'custom') {
              onPresetChange(next);
            }
          }}
        >
          {PRESETS.map((entry) => (
            <option value={entry.value} key={entry.value}>
              {entry.label}
            </option>
          ))}
        </select>
        {spanLabel ? (
          <span
            className="bb-badge bb-diffbar-span"
            title="Commits included between Base and Target"
          >
            {spanLabel}
          </span>
        ) : null}
        {diff?.truncated ? (
          <span
            className="bb-badge bb-badge-warn"
            title="This comparison has more changed files than Breadboard renders"
          >
            Truncated
          </span>
        ) : null}
      </div>

      {preset === 'custom' ? (
        <div className="bb-diffrange-panel">
          {commitsError && !hasCommits ? (
            <div className="bb-diffrange-error" role="alert">
              <span title={commitsError}>{commitsError}</span>
              <button type="button" className="bb-btn bb-btn-small" onClick={onRetryCommits}>
                Retry
              </button>
            </div>
          ) : (
            <>
              <div className="bb-diffrange-row">
                <span className="bb-diffrange-label">Base</span>
                <CommitCombobox
                  id="bb-diff-base"
                  ariaLabel="Base commit (older)"
                  options={baseOptions}
                  selectedId={resolvedBaseSha}
                  disabled={baseDisabled}
                  disabledTitle={
                    commitsLoading
                      ? 'Loading commit history…'
                      : 'This repository has no commits yet'
                  }
                  placeholder={basePlaceholder}
                  searchPlaceholder="Search older commit or SHA…"
                  footerNote={truncatedFooter}
                  onSelect={(option) => {
                    if (option.revision) onBaseCommitChange(option.revision);
                  }}
                />
              </div>

              <div className="bb-diffrange-row">
                <span className="bb-diffrange-label">Target</span>
                <CommitCombobox
                  id="bb-diff-target"
                  ariaLabel="Target commit (newer)"
                  options={targetOptions}
                  selectedId={selectedTargetId}
                  disabled={targetDisabled}
                  disabledTitle={
                    commitsLoading
                      ? 'Loading commit history…'
                      : !hasCommits
                        ? 'This repository has no commits yet'
                        : 'Select a base commit first'
                  }
                  placeholder={targetPlaceholder}
                  searchPlaceholder="Search succeeding commit or working tree…"
                  emptyText="No matching succeeding commits"
                  onSelect={(option) => onTargetCommitChange(option.revision)}
                />
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
