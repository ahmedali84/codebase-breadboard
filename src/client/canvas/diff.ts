import type { BreadboardDiffStatus, BreadboardPin } from '../../shared/types.js';

/**
 * Fixed binary hues for diff pins, matching the A/M/D/unchanged contract:
 * additions green, modifications red, deletions hollow dashed red, unchanged
 * muted grey. They intentionally do not vary with community color.
 */
export const DIFF_ADDED_COLOR = '#3FB950';
export const DIFF_MODIFIED_COLOR = '#F85149';
export const DIFF_DELETED_COLOR = '#F85149';
export const DIFF_UNCHANGED_COLOR = '#94A3B8';

export interface PinTone {
  readonly color: string;
  readonly dashed: boolean;
  readonly filled: boolean;
  readonly dimmed: boolean;
  readonly statusLabel: string | null;
}

export function diffStatusLabel(status: BreadboardDiffStatus): string {
  switch (status) {
    case 'added':
      return 'Added';
    case 'modified':
      return 'Modified';
    case 'deleted':
      return 'Deleted';
    case 'unchanged':
      return 'Unchanged';
  }
}

export function diffTone(status: BreadboardDiffStatus): PinTone {
  switch (status) {
    case 'added':
      return {
        color: DIFF_ADDED_COLOR,
        dashed: false,
        filled: true,
        dimmed: false,
        statusLabel: 'Added',
      };
    case 'modified':
      return {
        color: DIFF_MODIFIED_COLOR,
        dashed: false,
        filled: true,
        dimmed: false,
        statusLabel: 'Modified',
      };
    case 'deleted':
      return {
        color: DIFF_DELETED_COLOR,
        dashed: true,
        filled: false,
        dimmed: false,
        statusLabel: 'Deleted',
      };
    case 'unchanged':
      return {
        color: DIFF_UNCHANGED_COLOR,
        dashed: false,
        filled: false,
        dimmed: true,
        statusLabel: 'Unchanged',
      };
  }
}

/**
 * Symbol-row color for a pin.
 *
 * Git status is tracked at the file level, and Graphify stores only a
 * declaration's start line, so Breadboard cannot attribute a hunk to an
 * individual symbol. Diff-view symbol rows therefore stay neutral; the file pin
 * carries the status. Map symbols keep their community color.
 */
export function symbolToneColor(pin: BreadboardPin): string {
  return pin.diffStatus === undefined ? pin.communityColor : DIFF_UNCHANGED_COLOR;
}

/**
 * Marker styling for a pin. A pin without `diffStatus` is a Map pin and keeps
 * its community color; every pin in a Diff graph is tagged by the host overlay.
 */
export function pinTone(pin: BreadboardPin): PinTone {
  if (pin.diffStatus === undefined) {
    return {
      color: pin.communityColor,
      dashed: pin.isOrphan,
      filled: !pin.isOrphan,
      dimmed: false,
      statusLabel: null,
    };
  }
  return diffTone(pin.diffStatus);
}
