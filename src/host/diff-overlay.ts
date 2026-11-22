import type {
  BreadboardDiffCounts,
  BreadboardDiffStatus,
  BreadboardPin,
  BreadboardRail,
  BreadboardSection,
  ProjectedGraph,
} from '../shared/types.js';
import type { GitDiffEntry } from './git-diff.js';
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

/**
 * Layer a Git comparison over the current AST projection.
 *
 * Every projected pin gets a status (`unchanged` when Git did not report it),
 * and every changed path missing from the projection becomes a symbol-less
 * pin. Rails, sections, and pins keep the projection's deterministic ordering
 * so added files land alphabetically instead of at the end.
 */
export function applyDiffOverlay(
  graph: ProjectedGraph,
  entries: readonly GitDiffEntry[],
): DiffOverlayResult {
  const changed = statusMapOf(entries);
  const pins: BreadboardPin[] = [];
  const seen = new Set<string>();

  for (const rail of graph.rails) {
    for (const section of rail.sections) {
      for (const pin of section.pins) {
        seen.add(pin.filePath);
        pins.push({
          ...pin,
          diffStatus: changed.get(pin.filePath) ?? 'unchanged',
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
