import type {
  BreadboardDiffStatus,
  BreadboardPin,
  BreadboardSymbol,
} from '@breadboard/core/shared';

/**
 * Fixed binary hues for diff pins, matching the A/M/D/unchanged contract:
 * additions green, modifications red, deletions hollow dashed red, unchanged
 * muted grey. They intentionally do not vary with community color.
 */
export const DIFF_ADDED_COLOR = '#3FB950';
export const DIFF_MODIFIED_COLOR = '#F85149';
export const DIFF_DELETED_COLOR = '#F85149';
export const DIFF_UNCHANGED_COLOR = '#94A3B8';

/** File-level change tally shown on collapsed rails and folded sections. */
export interface DiffSummary {
  readonly added: number;
  readonly modified: number;
  readonly deleted: number;
  /** added + modified + deleted */
  readonly changed: number;
}

export interface DiffSummarySegment {
  readonly color: string;
  readonly count: number;
  readonly label: string;
}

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

/** Count the changed files among a rail's or section's pins. */
export function summarizeDiffPins(pins: readonly BreadboardPin[]): DiffSummary {
  let added = 0;
  let modified = 0;
  let deleted = 0;
  for (const pin of pins) {
    if (pin.diffStatus === 'added') added += 1;
    else if (pin.diffStatus === 'modified') modified += 1;
    else if (pin.diffStatus === 'deleted') deleted += 1;
  }
  return { added, modified, deleted, changed: added + modified + deleted };
}

/** Compact counts such as `+2 ~1 -1`; empty when nothing changed. */
export function diffSummaryText(summary: DiffSummary): string {
  const parts: string[] = [];
  if (summary.added > 0) parts.push(`+${summary.added}`);
  if (summary.modified > 0) parts.push(`~${summary.modified}`);
  if (summary.deleted > 0) parts.push(`-${summary.deleted}`);
  return parts.join(' ');
}

/** Spelling-out form for titles and ARIA labels. */
export function diffSummaryDescription(summary: DiffSummary): string {
  const parts: string[] = [];
  if (summary.added > 0) parts.push(`${summary.added} added`);
  if (summary.modified > 0) parts.push(`${summary.modified} modified`);
  if (summary.deleted > 0) parts.push(`${summary.deleted} deleted`);
  return parts.join(', ');
}

/**
 * One accent for a collapsed rail/section: green when it only gained files,
 * red as soon as anything was modified or deleted. Counts carry the detail.
 */
export function diffCueColor(summary: DiffSummary): string | null {
  if (summary.changed === 0) return null;
  return summary.modified + summary.deleted > 0 ? DIFF_MODIFIED_COLOR : DIFF_ADDED_COLOR;
}

/** Colored proportional segments for the micro-bar on a hidden rail chip. */
export function diffSummarySegments(summary: DiffSummary): readonly DiffSummarySegment[] {
  const segments: DiffSummarySegment[] = [];
  if (summary.added > 0) {
    segments.push({ color: DIFF_ADDED_COLOR, count: summary.added, label: 'added' });
  }
  if (summary.modified > 0) {
    segments.push({ color: DIFF_MODIFIED_COLOR, count: summary.modified, label: 'modified' });
  }
  if (summary.deleted > 0) {
    segments.push({ color: DIFF_DELETED_COLOR, count: summary.deleted, label: 'deleted' });
  }
  return segments;
}

/**
 * Marker styling for a symbol row.
 *
 * Map symbols keep their parent file's community color (or turn quiet hollow
 * grey when another community is isolated in the Legend). Diff symbols use
 * their hunk-attributed Git status (`added` green, `modified` red, `unchanged`
 * muted grey), matching file pins.
 */
export function symbolTone(
  pin: Pick<BreadboardPin, 'communityColor' | 'diffStatus'>,
  symbol: Pick<BreadboardSymbol, 'diffStatus'>,
  communityDimmed = false,
): PinTone {
  if (pin.diffStatus === undefined && symbol.diffStatus === undefined) {
    if (communityDimmed) {
      return {
        color: DIFF_UNCHANGED_COLOR,
        dashed: false,
        filled: false,
        dimmed: true,
        statusLabel: null,
      };
    }
    return {
      color: pin.communityColor,
      dashed: false,
      filled: true,
      dimmed: false,
      statusLabel: null,
    };
  }
  return diffTone(symbol.diffStatus ?? 'unchanged');
}

/**
 * Marker styling for a pin. A pin without `diffStatus` is a Map pin and keeps
 * its community color (or turns quiet hollow grey when another community is
 * isolated in the Legend, while preserving orphan dashed outlines); every pin
 * in a Diff graph is tagged by the host overlay.
 */
export function pinTone(pin: BreadboardPin, communityDimmed = false): PinTone {
  if (pin.diffStatus === undefined) {
    if (communityDimmed) {
      return {
        color: DIFF_UNCHANGED_COLOR,
        dashed: pin.isOrphan,
        filled: false,
        dimmed: true,
        statusLabel: null,
      };
    }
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
