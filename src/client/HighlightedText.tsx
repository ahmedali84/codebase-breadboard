import React from 'react';
import type { TextRange } from './canvas/search.js';

export interface HighlightedTextProps {
  readonly text: string;
  readonly ranges: readonly TextRange[];
  readonly markClassName?: string;
}

/**
 * Render `text` with `<mark>` spans around the sorted, non-overlapping `ranges`.
 * Falls back to a plain string when there are no ranges to avoid extra nodes.
 */
export function HighlightedText({
  text,
  ranges,
  markClassName = 'bb-search-mark',
}: HighlightedTextProps): React.ReactElement {
  if (ranges.length === 0) return <>{text}</>;

  const parts: React.ReactNode[] = [];
  let cursor = 0;

  for (let i = 0; i < ranges.length; i += 1) {
    const range = ranges[i]!;
    const start = Math.max(cursor, Math.min(text.length, range.start));
    const end = Math.max(start, Math.min(text.length, range.end));
    if (start > cursor) {
      parts.push(text.slice(cursor, start));
    }
    if (end > start) {
      parts.push(
        <mark className={markClassName} key={`${start}-${end}`}>
          {text.slice(start, end)}
        </mark>,
      );
    }
    cursor = end;
  }

  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }

  return <>{parts}</>;
}
