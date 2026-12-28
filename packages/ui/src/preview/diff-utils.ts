import type { BreadboardDiffStatus } from '@breadboard/core/shared';
import type { CodePreviewDiffHunk, CodePreviewDiffLine } from './types.js';

const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

export interface ParsedUnifiedDiff {
  readonly status: BreadboardDiffStatus;
  readonly additions: number;
  readonly deletions: number;
  readonly hunks: readonly CodePreviewDiffHunk[];
  readonly binary: boolean;
}

/**
 * Parse unified `git diff` output (`-U3`, `--no-color`) into structured hunks
 * with 1-based `oldLine` / `newLine` coordinates on every line.
 */
export function parseUnifiedDiff(rawPatch: string): ParsedUnifiedDiff {
  const normalized = rawPatch.replace(/\r\n/g, '\n');
  if (!normalized.trim()) {
    return {
      status: 'unchanged',
      additions: 0,
      deletions: 0,
      hunks: [],
      binary: false,
    };
  }

  const lines = normalized.split('\n');
  // Drop trailing synthetic empty element from trailing newline
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  let binary = false;
  let sawNewFile = false;
  let sawDeletedFile = false;
  let sawRenamed = false;
  let additions = 0;
  let deletions = 0;

  const hunks: CodePreviewDiffHunk[] = [];
  let currentHunk: {
    header: string;
    oldStart: number;
    oldCount: number;
    newStart: number;
    newCount: number;
    lines: CodePreviewDiffLine[];
  } | null = null;
  let oldCursor = 0;
  let newCursor = 0;

  for (const rawLine of lines) {
    if (!currentHunk) {
      if (
        rawLine.startsWith('Binary files ') ||
        rawLine === 'GIT binary patch' ||
        rawLine.startsWith('Binary file ')
      ) {
        binary = true;
      } else if (rawLine.startsWith('new file mode ') || rawLine === '--- /dev/null') {
        sawNewFile = true;
      } else if (rawLine.startsWith('deleted file mode ') || rawLine === '+++ /dev/null') {
        sawDeletedFile = true;
      } else if (rawLine.startsWith('rename from ') || rawLine.startsWith('rename to ')) {
        sawRenamed = true;
      }
    }

    const match = HUNK_HEADER_RE.exec(rawLine);
    if (match) {
      const oldStart = Number(match[1]);
      const oldCount = match[2] !== undefined ? Number(match[2]) : 1;
      const newStart = Number(match[3]);
      const newCount = match[4] !== undefined ? Number(match[4]) : 1;
      currentHunk = {
        header: rawLine,
        oldStart,
        oldCount,
        newStart,
        newCount,
        lines: [],
      };
      hunks.push(currentHunk);
      oldCursor = oldStart;
      newCursor = newStart;
      continue;
    }

    if (!currentHunk) continue;

    // A new `diff --git` header ends the previous hunk (defensive if multi-file text is passed)
    if (rawLine.startsWith('diff --git ')) {
      currentHunk = null;
      continue;
    }

    if (rawLine.startsWith('\\ No newline at end of file')) {
      continue;
    }

    const prefix = rawLine[0];
    const text = rawLine.slice(1);
    if (prefix === '+') {
      currentHunk.lines.push({
        kind: 'add',
        oldLine: null,
        newLine: newCursor,
        text,
      });
      newCursor += 1;
      additions += 1;
    } else if (prefix === '-') {
      currentHunk.lines.push({
        kind: 'delete',
        oldLine: oldCursor,
        newLine: null,
        text,
      });
      oldCursor += 1;
      deletions += 1;
    } else if (prefix === ' ') {
      currentHunk.lines.push({
        kind: 'context',
        oldLine: oldCursor,
        newLine: newCursor,
        text,
      });
      oldCursor += 1;
      newCursor += 1;
    } else if (rawLine === '') {
      // Some tools emit an empty context line without the leading space
      currentHunk.lines.push({
        kind: 'context',
        oldLine: oldCursor,
        newLine: newCursor,
        text: '',
      });
      oldCursor += 1;
      newCursor += 1;
    }
  }

  let status: BreadboardDiffStatus = 'unchanged';
  if (sawNewFile) status = 'added';
  else if (sawDeletedFile) status = 'deleted';
  else if (sawRenamed) status = 'renamed';
  else if (hunks.length > 0 || binary) status = 'modified';

  return { status, additions, deletions, hunks, binary };
}

function splitTextLines(text: string): string[] {
  if (text.length === 0) return [];
  const normalized = text.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function formatHunkHeader(
  oldStart: number,
  oldCount: number,
  newStart: number,
  newCount: number,
): string {
  const oldPart = oldCount === 1 ? `${oldStart}` : `${oldStart},${oldCount}`;
  const newPart = newCount === 1 ? `${newStart}` : `${newStart},${newCount}`;
  return `@@ -${oldPart} +${newPart} @@`;
}

interface RawEditOp {
  readonly kind: 'equal' | 'delete' | 'add';
  readonly oldIndex: number | null;
  readonly newIndex: number | null;
  readonly text: string;
}

/**
 * Myers O((N + M) * D) line-diff algorithm on trimmed slices, with a bounded
 * edit-distance guard so pathological giant rewrites degrade cleanly to a
 * single replace hunk instead of stalling the UI thread.
 */
function diffLineSlices(
  oldLines: readonly string[],
  newLines: readonly string[],
  oldOffset: number,
  newOffset: number,
  maxEditDistance = 1500,
): RawEditOp[] {
  const n = oldLines.length;
  const m = newLines.length;
  if (n === 0 && m === 0) return [];
  if (n === 0) {
    return newLines.map((text, j) => ({
      kind: 'add',
      oldIndex: null,
      newIndex: newOffset + j,
      text,
    }));
  }
  if (m === 0) {
    return oldLines.map((text, i) => ({
      kind: 'delete',
      oldIndex: oldOffset + i,
      newIndex: null,
      text,
    }));
  }

  const maxD = Math.min(n + m, maxEditDistance);
  const offset = maxD;
  const v = new Int32Array(2 * maxD + 1);
  const trace: Int32Array[] = [];

  let foundD = -1;
  for (let d = 0; d <= maxD; d += 1) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!)) {
        x = v[offset + k + 1]!;
      } else {
        x = v[offset + k - 1]! + 1;
      }
      let y = x - k;
      while (x < n && y < m && oldLines[x] === newLines[y]) {
        x += 1;
        y += 1;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        foundD = d;
        break;
      }
    }
    if (foundD >= 0) break;
  }

  // Edit distance exceeded safety cap -> emit a clean replace block
  if (foundD < 0) {
    const out: RawEditOp[] = [];
    for (let i = 0; i < n; i += 1) {
      out.push({ kind: 'delete', oldIndex: oldOffset + i, newIndex: null, text: oldLines[i]! });
    }
    for (let j = 0; j < m; j += 1) {
      out.push({ kind: 'add', oldIndex: null, newIndex: newOffset + j, text: newLines[j]! });
    }
    return out;
  }

  // Backtrack Myers trace
  const reversed: RawEditOp[] = [];
  let x = n;
  let y = m;
  for (let d = foundD; d > 0; d -= 1) {
    const prev = trace[d]!;
    const k = x - y;
    let prevK: number;
    if (k === -d || (k !== d && prev[offset + k - 1]! < prev[offset + k + 1]!)) {
      prevK = k + 1;
    } else {
      prevK = k - 1;
    }
    const prevX = prev[offset + prevK]!;
    const prevY = prevX - prevK;

    while (x > prevX && y > prevY) {
      x -= 1;
      y -= 1;
      reversed.push({
        kind: 'equal',
        oldIndex: oldOffset + x,
        newIndex: newOffset + y,
        text: oldLines[x]!,
      });
    }

    if (x === prevX) {
      y -= 1;
      reversed.push({
        kind: 'add',
        oldIndex: null,
        newIndex: newOffset + y,
        text: newLines[y]!,
      });
    } else {
      x -= 1;
      reversed.push({
        kind: 'delete',
        oldIndex: oldOffset + x,
        newIndex: null,
        text: oldLines[x]!,
      });
    }
  }

  while (x > 0 && y > 0) {
    x -= 1;
    y -= 1;
    reversed.push({
      kind: 'equal',
      oldIndex: oldOffset + x,
      newIndex: newOffset + y,
      text: oldLines[x]!,
    });
  }

  reversed.reverse();
  return reversed;
}

/**
 * Build unified diff hunks (`-U<contextLines>`) directly from `oldText` and
 * `newText`. Used for untracked files in standalone and for all in-browser
 * commit-range / working-tree diffs in the static Demo.
 */
export function buildUnifiedDiffFromTexts(
  oldText: string | null,
  newText: string | null,
  options: { readonly contextLines?: number } = {},
): Omit<ParsedUnifiedDiff, 'binary'> {
  const contextLines = Math.max(0, Math.trunc(options.contextLines ?? 3));

  if (oldText === null && newText === null) {
    return { status: 'unchanged', additions: 0, deletions: 0, hunks: [] };
  }

  if (oldText === null) {
    const newLines = splitTextLines(newText ?? '');
    if (newLines.length === 0) {
      return { status: 'added', additions: 0, deletions: 0, hunks: [] };
    }
    const lines: CodePreviewDiffLine[] = newLines.map((text, idx) => ({
      kind: 'add',
      oldLine: null,
      newLine: idx + 1,
      text,
    }));
    return {
      status: 'added',
      additions: lines.length,
      deletions: 0,
      hunks: [
        {
          header: formatHunkHeader(0, 0, 1, lines.length),
          oldStart: 0,
          oldCount: 0,
          newStart: 1,
          newCount: lines.length,
          lines,
        },
      ],
    };
  }

  if (newText === null) {
    const oldLines = splitTextLines(oldText);
    if (oldLines.length === 0) {
      return { status: 'deleted', additions: 0, deletions: 0, hunks: [] };
    }
    const lines: CodePreviewDiffLine[] = oldLines.map((text, idx) => ({
      kind: 'delete',
      oldLine: idx + 1,
      newLine: null,
      text,
    }));
    return {
      status: 'deleted',
      additions: 0,
      deletions: lines.length,
      hunks: [
        {
          header: formatHunkHeader(1, lines.length, 0, 0),
          oldStart: 1,
          oldCount: lines.length,
          newStart: 0,
          newCount: 0,
          lines,
        },
      ],
    };
  }

  if (oldText === newText) {
    return { status: 'unchanged', additions: 0, deletions: 0, hunks: [] };
  }

  const oldLines = splitTextLines(oldText);
  const newLines = splitTextLines(newText);

  // Trim identical prefix & suffix before running Myers so large files stay instant
  let prefix = 0;
  const minLen = Math.min(oldLines.length, newLines.length);
  while (prefix < minLen && oldLines[prefix] === newLines[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  if (prefix === oldLines.length && prefix === newLines.length) {
    return { status: 'unchanged', additions: 0, deletions: 0, hunks: [] };
  }

  const middleOps = diffLineSlices(
    oldLines.slice(prefix, oldLines.length - suffix),
    newLines.slice(prefix, newLines.length - suffix),
    prefix,
    prefix,
  );

  // Assemble full op list with only the context edges we need around the middle slice
  const leadingContextStart = Math.max(0, prefix - contextLines);
  const trailingContextEnd = Math.min(suffix, contextLines);
  const ops: RawEditOp[] = [];
  for (let i = leadingContextStart; i < prefix; i += 1) {
    ops.push({ kind: 'equal', oldIndex: i, newIndex: i, text: oldLines[i]! });
  }
  for (const op of middleOps) ops.push(op);
  for (let s = 0; s < trailingContextEnd; s += 1) {
    const oldIdx = oldLines.length - suffix + s;
    const newIdx = newLines.length - suffix + s;
    ops.push({ kind: 'equal', oldIndex: oldIdx, newIndex: newIdx, text: oldLines[oldIdx]! });
  }

  // Group non-equal ops into unified hunks separated by > 2 * contextLines equals
  const changeRanges: Array<{ start: number; end: number }> = [];
  let idx = 0;
  while (idx < ops.length) {
    if (ops[idx]!.kind === 'equal') {
      idx += 1;
      continue;
    }
    const start = idx;
    while (idx < ops.length && ops[idx]!.kind !== 'equal') idx += 1;
    const end = idx; // exclusive
    const prev = changeRanges[changeRanges.length - 1];
    if (prev && start - prev.end <= contextLines * 2) {
      prev.end = end;
    } else {
      changeRanges.push({ start, end });
    }
  }

  if (changeRanges.length === 0) {
    return { status: 'unchanged', additions: 0, deletions: 0, hunks: [] };
  }

  let additions = 0;
  let deletions = 0;
  const hunks: CodePreviewDiffHunk[] = [];

  for (const range of changeRanges) {
    const sliceStart = Math.max(0, range.start - contextLines);
    const sliceEnd = Math.min(ops.length, range.end + contextLines);
    const hunkLines: CodePreviewDiffLine[] = [];

    let firstOld: number | null = null;
    let firstNew: number | null = null;
    let oldCount = 0;
    let newCount = 0;

    for (let i = sliceStart; i < sliceEnd; i += 1) {
      const op = ops[i]!;
      if (op.kind === 'equal') {
        const oldLine = op.oldIndex! + 1;
        const newLine = op.newIndex! + 1;
        if (firstOld === null) firstOld = oldLine;
        if (firstNew === null) firstNew = newLine;
        oldCount += 1;
        newCount += 1;
        hunkLines.push({ kind: 'context', oldLine, newLine, text: op.text });
      } else if (op.kind === 'delete') {
        const oldLine = op.oldIndex! + 1;
        if (firstOld === null) firstOld = oldLine;
        oldCount += 1;
        deletions += 1;
        hunkLines.push({ kind: 'delete', oldLine, newLine: null, text: op.text });
      } else {
        const newLine = op.newIndex! + 1;
        if (firstNew === null) firstNew = newLine;
        newCount += 1;
        additions += 1;
        hunkLines.push({ kind: 'add', oldLine: null, newLine, text: op.text });
      }
    }

    const oldStart = firstOld ?? (oldCount === 0 ? 0 : 1);
    const newStart = firstNew ?? (newCount === 0 ? 0 : 1);

    hunks.push({
      header: formatHunkHeader(oldStart, oldCount, newStart, newCount),
      oldStart,
      oldCount,
      newStart,
      newCount,
      lines: hunkLines,
    });
  }

  return {
    status: 'modified',
    additions,
    deletions,
    hunks,
  };
}
