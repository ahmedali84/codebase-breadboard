import React from 'react';
import type { BreadboardDiffInfo } from '../shared/types.js';

export type DiffPreset = 'worktree' | 'lastCommit' | 'custom';

export interface DiffBarProps {
  readonly diff: BreadboardDiffInfo | null;
  readonly preset: DiffPreset;
  readonly baseDraft: string;
  readonly targetDraft: string;
  readonly onPresetChange: (preset: DiffPreset) => void;
  readonly onBaseDraftChange: (value: string) => void;
  readonly onTargetDraftChange: (value: string) => void;
  readonly onApply: () => void;
}

const PRESETS: readonly { value: DiffPreset; label: string }[] = [
  { value: 'worktree', label: 'Working tree' },
  { value: 'lastCommit', label: 'Last commit' },
  { value: 'custom', label: 'Custom range…' },
];

/**
 * Comparison-range controls for a Diff graph.
 *
 * Presets cover the common cases; Custom exposes a base/target pair where an
 * empty target means the working tree. A native select keeps the compact bar
 * usable inside the narrow right sidebar.
 */
export function DiffBar({
  diff,
  preset,
  baseDraft,
  targetDraft,
  onPresetChange,
  onBaseDraftChange,
  onTargetDraftChange,
  onApply,
}: DiffBarProps) {
  return (
    <div className="bb-diffbar" role="group" aria-label="Diff comparison range">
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
      {preset === 'custom' ? (
        <form
          className="bb-diffrange-form"
          onSubmit={(event) => {
            event.preventDefault();
            onApply();
          }}
        >
          <input
            className="bb-input"
            value={baseDraft}
            placeholder="base (HEAD)"
            aria-label="Base revision"
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => onBaseDraftChange(event.target.value)}
          />
          <span className="bb-diffbar-sep" aria-hidden="true">
            →
          </span>
          <input
            className="bb-input"
            value={targetDraft}
            placeholder="target (working tree)"
            aria-label="Target revision"
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => onTargetDraftChange(event.target.value)}
          />
          <button type="submit" className="bb-btn bb-btn-small">
            Apply
          </button>
        </form>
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
  );
}
