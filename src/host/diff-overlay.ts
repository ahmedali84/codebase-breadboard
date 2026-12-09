import type {
  BreadboardDiffCounts,
  BreadboardDiffStatus,
  BreadboardPin,
  BreadboardRail,
  BreadboardSection,
  BreadboardSymbol,
  ProjectedGraph,
} from '../shared/types.js';
import type { GitDiffEntry, GitDiffHunk } from './git-diff.js';
import { compareStableNames, communityColor, splitPathForBreadboard } from './projection.js';

export interface DiffOverlayResult {
  readonly graph: ProjectedGraph;
  readonly counts: BreadboardDiffCounts;
}

function statusMapOf(entries: readonly GitDiffEntry[]): Map<string, BreadboardDiffStatus> {
  const changed = new Map<string, BreadboardDiffStatus>();
  for (const entry of entries) changed.set(entry.path, entry.status);
  return changed;
}

/**
 * A changed file that is not in the AST index (a deleted file, a doc/config
 * change, or a file added after the last index) still deserves a pin.
 *
 * It has no symbols or wires because there is no indexed source for it, and it
 * renders as an orphan; the diff status supplies its color.
 */
function synthesizedPin(filePath: string, status: BreadboardDiffStatus): BreadboardPin {
  const { railId, sectionId, fileName } = splitPathForBreadboard(filePath);
  return {
    id: filePath,
    filePath,
    fileName,
    railId,
    sectionId,
    community: null,
    communityColor: communityColor(null),
    symbolCount: 0,
    symbols: [],
    inDegree: 0,
    outDegree: 0,
    totalDegree: 0,
    normalizedSize: 0,
    isOrphan: true,
    diffStatus: status,
  };
}

const IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function symbolBaseName(label: string | undefined): string | null {
  if (!label) return null;
  const trimmed = label.trim();
  if (!trimmed) return null;
  const dot = trimmed.lastIndexOf('.');
  const candidate = dot >= 0 ? trimmed.slice(dot + 1) : trimmed;
  return IDENTIFIER_RE.test(candidate) ? candidate : null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function mentionsIdentifier(lines: readonly string[], identifier: string): boolean {
  if (lines.length === 0) return false;
  const pattern = new RegExp(`(?<![A-Za-z0-9_$])${escapeRegExp(identifier)}(?![A-Za-z0-9_$])`);
  return lines.some((line) => pattern.test(line));
}

function hunkOverlapsSpan(hunk: GitDiffHunk, start: number, end: number): boolean {
  if (hunk.newCount > 0) {
    const hunkStart = hunk.newStart;
    const hunkEnd = hunk.newStart + hunk.newCount - 1;
    return hunkStart <= end && hunkEnd >= start;
  }
  if (hunk.oldCount > 0 && hunk.newCount === 0) {
    // Pure deletion sits after `newStart` and before `newStart + 1`.
    // Only deletions strictly inside `[start, end]` modify this symbol.
    return start <= hunk.newStart && hunk.newStart < end;
  }
  return false;
}

function isCoveredAsAdded(
  start: number,
  end: number,
  hunk: GitDiffHunk,
  baseName: string | null,
): boolean {
  if (hunk.newCount <= 0) return false;
  const hunkStart = hunk.newStart;
  const hunkEnd = hunk.newStart + hunk.newCount - 1;

  // A pure-insertion hunk covering the full span is always `added`.
  if (hunk.oldCount === 0 && hunkStart <= start && hunkEnd >= end) {
    return true;
  }

  // When an edit immediately precedes a new declaration, Git often merges them
  // into one hunk and slides the closing delimiter (`}`) onto the new symbol's
  // `endLine`. If the hunk covers `[start, end - 1]` (or `[start, end]` for
  // single-line symbols) and none of its removed lines mention this symbol's
  // name, treat the declaration as newly added.
  const requiredEnd = end > start ? end - 1 : end;
  if (hunkStart > start || hunkEnd < requiredEnd) return false;
  if (hunk.oldCount === 0) return true;
  if (!hunk.removedLines || !baseName) return false;
  return !mentionsIdentifier(hunk.removedLines, baseName);
}

/**
 * Classify one symbol inside a modified file against zero-context Git hunks.
 *
 * - Covered by a pure-insertion hunk (or a merged hunk whose removed lines do
 *   not reference this symbol) -> `added`
 * - Overlaps any modified hunk, partial insertion, or interior deletion point -> `modified`
 * - Untouched (or missing line span) -> `unchanged`
 */
export function classifySymbolDiff(
  symbol: Pick<BreadboardSymbol, 'startLine' | 'endLine'> & { readonly label?: string },
  hunks: readonly GitDiffHunk[],
): BreadboardDiffStatus {
  if (symbol.startLine === undefined || symbol.endLine === undefined || hunks.length === 0) {
    return 'unchanged';
  }
  const start = symbol.startLine;
  const end = Math.max(start, symbol.endLine);

  let overlappingCount = 0;
  let soleHunk: GitDiffHunk | null = null;
  for (const hunk of hunks) {
    if (!hunkOverlapsSpan(hunk, start, end)) continue;
    overlappingCount += 1;
    soleHunk = hunk;
  }

  if (overlappingCount === 0) return 'unchanged';
  if (
    overlappingCount === 1 &&
    soleHunk !== null &&
    isCoveredAsAdded(start, end, soleHunk, symbolBaseName(symbol.label))
  ) {
    return 'added';
  }
  return 'modified';
}

function overlayPinSymbols(
  symbols: readonly BreadboardSymbol[],
  fileStatus: BreadboardDiffStatus,
  hunks: readonly GitDiffHunk[] | undefined,
): readonly BreadboardSymbol[] {
  if (symbols.length === 0) return symbols;

  if (fileStatus === 'added') {
    return symbols.map((symbol) => ({ ...symbol, diffStatus: 'added' }));
  }

  if (fileStatus !== 'modified' || !hunks || hunks.length === 0) {
    return symbols.map((symbol) => ({ ...symbol, diffStatus: 'unchanged' }));
  }

  const statuses = new Map<string, BreadboardDiffStatus>();
  const changedOwnerIds = new Set<string>();

  for (const symbol of symbols) {
    const status = classifySymbolDiff(symbol, hunks);
    statuses.set(symbol.id, status);
    if (symbol.parentId && (status === 'added' || status === 'modified')) {
      changedOwnerIds.add(symbol.parentId);
    }
  }

  return symbols.map((symbol) => {
    let status = statuses.get(symbol.id) ?? 'unchanged';
    // Out-of-line methods (e.g. Go receivers / Rust impl blocks) sit outside
    // their owner type's span; promote unchanged owners so collapsed classes
    // still signal member changes.
    if (status === 'unchanged' && changedOwnerIds.has(symbol.id)) {
      status = 'modified';
    }
    return { ...symbol, diffStatus: status };
  });
}

/**
 * Layer a Git comparison over the current AST projection.
 *
 * Every projected pin gets a status (`unchanged` when Git did not report it),
 * its symbols receive per-symbol status (`added` / `modified` / `unchanged`)
 * from file status + zero-context line hunks, and every changed path missing
 * from the projection becomes a symbol-less pin. Rails, sections, and pins keep
 * the projection's deterministic ordering so added files land alphabetically
 * instead of at the end.
 */
export function applyDiffOverlay(
  graph: ProjectedGraph,
  entries: readonly GitDiffEntry[],
  hunksByPath?: ReadonlyMap<string, readonly GitDiffHunk[]>,
): DiffOverlayResult {
  const changed = statusMapOf(entries);
  const pins: BreadboardPin[] = [];
  const seen = new Set<string>();

  for (const rail of graph.rails) {
    for (const section of rail.sections) {
      for (const pin of section.pins) {
        seen.add(pin.filePath);
        const fileStatus = changed.get(pin.filePath) ?? 'unchanged';
        pins.push({
          ...pin,
          symbols: overlayPinSymbols(pin.symbols, fileStatus, hunksByPath?.get(pin.filePath)),
          diffStatus: fileStatus,
        });
      }
    }
  }

  let added = 0;
  let modified = 0;
  let deleted = 0;
  for (const [path, status] of changed) {
    if (status === 'added') added += 1;
    else if (status === 'modified') modified += 1;
    else if (status === 'deleted') deleted += 1;
    if (seen.has(path)) continue;
    seen.add(path);
    pins.push(synthesizedPin(path, status));
  }

  const railMap = new Map<string, Map<string, BreadboardPin[]>>();
  for (const pin of pins) {
    let sections = railMap.get(pin.railId);
    if (!sections) {
      sections = new Map<string, BreadboardPin[]>();
      railMap.set(pin.railId, sections);
    }
    let sectionPins = sections.get(pin.sectionId);
    if (!sectionPins) {
      sectionPins = [];
      sections.set(pin.sectionId, sectionPins);
    }
    sectionPins.push(pin);
  }

  let symbolCount = 0;
  let orphanCount = 0;
  const rails: BreadboardRail[] = [...railMap.entries()]
    .sort(([a], [b]) => compareStableNames(a, b))
    .map(([railId, sectionMap]) => {
      const sections: BreadboardSection[] = [...sectionMap.entries()]
        .sort(([a], [b]) => compareStableNames(a, b))
        .map(([sectionId, sectionPins]) => ({
          id: sectionId,
          label: sectionId === '(root)' ? '' : sectionId,
          pins: sectionPins.sort((a, b) => compareStableNames(a.fileName, b.fileName)),
        }));

      let fileCount = 0;
      let railSymbols = 0;
      let railOrphans = 0;
      for (const section of sections) {
        fileCount += section.pins.length;
        for (const pin of section.pins) {
          railSymbols += pin.symbolCount;
          if (pin.isOrphan) railOrphans += 1;
        }
      }
      symbolCount += railSymbols;
      orphanCount += railOrphans;

      return {
        id: railId,
        label: railId,
        sections,
        fileCount,
        symbolCount: railSymbols,
        orphanCount: railOrphans,
      };
    });

  const fileCount = pins.length;
  const unchanged = Math.max(0, fileCount - changed.size);

  return {
    graph: {
      ...graph,
      rails,
      stats: {
        ...graph.stats,
        totalNodes: fileCount + symbolCount,
        fileCount,
        symbolCount,
        orphanCount,
        railCount: rails.length,
      },
    },
    counts: { added, modified, deleted, unchanged },
  };
}
