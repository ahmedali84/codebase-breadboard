import { describe, expect, test } from 'bun:test';
import {
  DIFF_ADDED_COLOR,
  DIFF_DELETED_COLOR,
  DIFF_MODIFIED_COLOR,
  DIFF_UNCHANGED_COLOR,
  diffCueColor,
  diffStatusLabel,
  diffSummaryDescription,
  diffSummarySegments,
  diffSummaryText,
  pinTone,
  summarizeDiffPins,
  symbolTone,
} from '../src/client/canvas/diff.js';
import type { BreadboardDiffStatus, BreadboardPin, BreadboardSymbol } from '../src/shared/types.js';

function pin(diffStatus?: BreadboardDiffStatus, isOrphan = false): BreadboardPin {
  return {
    id: 'src/a.ts',
    filePath: 'src/a.ts',
    fileName: 'a.ts',
    railId: 'src',
    sectionId: '(root)',
    community: 2,
    communityColor: '#4E79A7',
    symbolCount: 1,
    symbols: [],
    inDegree: 0,
    outDegree: 0,
    totalDegree: 0,
    normalizedSize: 0,
    isOrphan,
    diffStatus,
  };
}

describe('pin tones', () => {
  test('Map pins keep their community color and orphan cue, and turn quiet grey when dimmed by community isolation', () => {
    expect(pinTone(pin())).toEqual({
      color: '#4E79A7',
      dashed: false,
      filled: true,
      dimmed: false,
      statusLabel: null,
    });
    expect(pinTone(pin(undefined, true))).toMatchObject({
      color: '#4E79A7',
      dashed: true,
      filled: false,
    });
    expect(pinTone(pin(), true)).toEqual({
      color: DIFF_UNCHANGED_COLOR,
      dashed: false,
      filled: false,
      dimmed: true,
      statusLabel: null,
    });
    // Non-isolated orphans turn quiet grey while preserving their dashed outline.
    expect(pinTone(pin(undefined, true), true)).toEqual({
      color: DIFF_UNCHANGED_COLOR,
      dashed: true,
      filled: false,
      dimmed: true,
      statusLabel: null,
    });
    // Diff pins are never overridden by Map community isolation.
    expect(pinTone(pin('added'), true)).toMatchObject({
      color: DIFF_ADDED_COLOR,
      filled: true,
      dimmed: false,
    });
  });

  test('diff statuses use fixed binary colors', () => {
    expect(pinTone(pin('added'))).toMatchObject({
      color: DIFF_ADDED_COLOR,
      filled: true,
      dashed: false,
      dimmed: false,
    });
    expect(pinTone(pin('modified'))).toMatchObject({
      color: DIFF_MODIFIED_COLOR,
      filled: true,
      dashed: false,
    });
    expect(pinTone(pin('deleted'))).toMatchObject({
      color: DIFF_DELETED_COLOR,
      filled: false,
      dashed: true,
    });
    expect(pinTone(pin('unchanged'))).toMatchObject({
      color: DIFF_UNCHANGED_COLOR,
      filled: false,
      dashed: false,
      dimmed: true,
    });
  });

  test('Map symbols keep their community color while Diff symbols reflect their own status', () => {
    const sym = (diffStatus?: BreadboardDiffStatus): Pick<BreadboardSymbol, 'diffStatus'> => ({
      diffStatus,
    });

    expect(symbolTone(pin(), sym())).toEqual({
      color: '#4E79A7',
      dashed: false,
      filled: true,
      dimmed: false,
      statusLabel: null,
    });
    expect(symbolTone(pin(), sym(), true)).toEqual({
      color: DIFF_UNCHANGED_COLOR,
      dashed: false,
      filled: false,
      dimmed: true,
      statusLabel: null,
    });
    expect(symbolTone(pin('modified'), sym('added'))).toMatchObject({
      color: DIFF_ADDED_COLOR,
      filled: true,
      dashed: false,
      dimmed: false,
      statusLabel: 'Added',
    });
    expect(symbolTone(pin('modified'), sym('modified'))).toMatchObject({
      color: DIFF_MODIFIED_COLOR,
      filled: true,
      dashed: false,
      dimmed: false,
      statusLabel: 'Modified',
    });
    expect(symbolTone(pin('modified'), sym('unchanged'))).toMatchObject({
      color: DIFF_UNCHANGED_COLOR,
      filled: false,
      dashed: false,
      dimmed: true,
      statusLabel: 'Unchanged',
    });
    // Fallback when a Diff pin carries a symbol without diffStatus.
    expect(symbolTone(pin('modified'), sym())).toMatchObject({
      color: DIFF_UNCHANGED_COLOR,
      filled: false,
      dimmed: true,
      statusLabel: 'Unchanged',
    });
  });

  test('summarizes changed files for collapsed rails and folded sections', () => {
    const summary = summarizeDiffPins([
      pin(),
      pin('unchanged'),
      pin('added'),
      pin('modified'),
      pin('modified'),
      pin('deleted'),
    ]);

    expect(summary).toEqual({ added: 1, modified: 2, deleted: 1, changed: 4 });
    expect(summarizeDiffPins([pin(), pin('unchanged')])).toEqual({
      added: 0,
      modified: 0,
      deleted: 0,
      changed: 0,
    });
    expect(diffSummaryText(summary)).toBe('+1 ~2 -1');
    expect(diffSummaryText(summarizeDiffPins([]))).toBe('');
    expect(diffSummaryDescription(summary)).toBe('1 added, 2 modified, 1 deleted');
    expect(diffSummarySegments(summary)).toEqual([
      { color: DIFF_ADDED_COLOR, count: 1, label: 'added' },
      { color: DIFF_MODIFIED_COLOR, count: 2, label: 'modified' },
      { color: DIFF_DELETED_COLOR, count: 1, label: 'deleted' },
    ]);
  });

  test('uses one accent for a collapsed cue and none when unchanged', () => {
    const zero = summarizeDiffPins([]);
    const added = summarizeDiffPins([pin('added')]);
    const modified = summarizeDiffPins([pin('modified')]);
    const mixed = summarizeDiffPins([pin('added'), pin('deleted')]);

    expect(diffCueColor(zero)).toBeNull();
    expect(diffCueColor(added)).toBe(DIFF_ADDED_COLOR);
    expect(diffCueColor(modified)).toBe(DIFF_MODIFIED_COLOR);
    expect(diffCueColor(mixed)).toBe(DIFF_MODIFIED_COLOR);
  });

  test('status labels are readable', () => {
    expect(diffStatusLabel('added')).toBe('Added');
    expect(diffStatusLabel('modified')).toBe('Modified');
    expect(diffStatusLabel('deleted')).toBe('Deleted');
    expect(diffStatusLabel('unchanged')).toBe('Unchanged');
  });
});
