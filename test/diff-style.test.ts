import { describe, expect, test } from 'bun:test';
import {
  DIFF_ADDED_COLOR,
  DIFF_DELETED_COLOR,
  DIFF_MODIFIED_COLOR,
  DIFF_UNCHANGED_COLOR,
  diffStatusLabel,
  pinTone,
  symbolToneColor,
} from '../src/client/canvas/diff.js';
import type { BreadboardDiffStatus, BreadboardPin } from '../src/shared/types.js';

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
  test('Map pins keep their community color and orphan cue', () => {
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

  test('Diff symbol rows stay neutral while Map symbols keep their community color', () => {
    expect(symbolToneColor(pin())).toBe('#4E79A7');
    for (const status of ['added', 'modified', 'deleted', 'unchanged'] as const) {
      expect(symbolToneColor(pin(status))).toBe(DIFF_UNCHANGED_COLOR);
    }
  });

  test('status labels are readable', () => {
    expect(diffStatusLabel('added')).toBe('Added');
    expect(diffStatusLabel('modified')).toBe('Modified');
    expect(diffStatusLabel('deleted')).toBe('Deleted');
    expect(diffStatusLabel('unchanged')).toBe('Unchanged');
  });
});
