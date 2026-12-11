import {
  clampCouplingResolution,
  clampRecencyBands,
  customLensId,
  isDefaultLensPreference,
  normalizeLensPreference,
  parseCustomLensId,
  type BreadboardCommunity,
  type BreadboardGraphUiState,
  type BreadboardLensPreference,
  type BreadboardPin,
  type BreadboardRail,
  type CommunityLensDescriptor,
  type CommunityLensId,
  type CommunityLensScale,
  type CustomCommunityScheme,
  type CustomSchemeStaleness,
  type ProjectedGraph,
  type WorkspaceGitRecencyResponse,
} from './types.js';
import { detectCommunities } from './leiden.js';

/** Categorical 12-color palette shared by Coupling and custom categorical lenses. */
export const COMMUNITY_PALETTE = [
  '#4E79A7',
  '#F28E2B',
  '#E15759',
  '#76B7B2',
  '#59A14F',
  '#EDC948',
  '#B07AA1',
  '#FF9DA7',
  '#9C755F',
  '#5B8FF9',
  '#36CFC9',
  '#9254DE',
] as const;

export const UNCLUSTERED_COLOR = '#94A3B8';

/** Vivid accent for uncommitted / dirty working-tree files in the Recency heatmap. */
export const RECENCY_UNCOMMITTED_COLOR = '#EC4899';

/**
 * Hand-calibrated warm-to-cool thermal stops (hottest -> coldest) for 1..6
 * adaptive Recency bands, chosen for clear contrast on small markers in both
 * light and dark themes.
 */
const RECENCY_THERMAL_RAMPS: Readonly<Record<number, readonly string[]>> = {
  1: ['#F97316'],
  2: ['#F97316', '#64748B'],
  3: ['#F97316', '#EAB308', '#64748B'],
  4: ['#F97316', '#EAB308', '#14B8A6', '#64748B'],
  5: ['#EF4444', '#F97316', '#EAB308', '#14B8A6', '#64748B'],
  6: ['#EF4444', '#F97316', '#EAB308', '#14B8A6', '#3B82F6', '#64748B'],
};

export interface CouplingResolutionPreset {
  readonly id: 'coarse' | 'balanced' | 'fine';
  readonly label: string;
  readonly resolution: number;
}

export const COUPLING_RESOLUTION_PRESETS: readonly CouplingResolutionPreset[] = [
  { id: 'coarse', label: 'Coarse', resolution: 0.5 },
  { id: 'balanced', label: 'Balanced', resolution: 1.0 },
  { id: 'fine', label: 'Fine', resolution: 1.8 },
];

export const RECENCY_BAND_OPTIONS = [2, 3, 4, 5, 6] as const;

/** Key used to isolate communities in the Legend (`null` represents Unclustered / No history). */
export type CommunityFilterKey = number | null;

export interface EvaluatedCommunityLens {
  readonly lensId: CommunityLensId;
  readonly label: string;
  readonly scale: CommunityLensScale;
  readonly communities: readonly BreadboardCommunity[];
  readonly pinCommunity: ReadonlyMap<string, number | null>;
  readonly pinColor: ReadonlyMap<string, string>;
  readonly unclusteredCount: number;
  readonly unclusteredLabel: string;
  readonly showUnclusteredInLegend: boolean;
  readonly meta: string;
}

export interface LegendCommunityItem {
  readonly key: CommunityFilterKey;
  readonly label: string;
  readonly color: string;
  readonly dashed: boolean;
  readonly totalCount: number;
  readonly visibleCount: number;
  readonly description?: string;
}

export function communityColor(communityId: number | null): string {
  if (communityId === null || communityId < 0) return UNCLUSTERED_COLOR;
  return COMMUNITY_PALETTE[communityId % COMMUNITY_PALETTE.length] ?? UNCLUSTERED_COLOR;
}

export function recencyBandColors(bandCount: number): readonly string[] {
  const clamped = Math.min(6, Math.max(1, Math.round(bandCount)));
  return RECENCY_THERMAL_RAMPS[clamped] ?? RECENCY_THERMAL_RAMPS[4]!;
}

/**
 * Derive human-readable community names from file paths: if >= 60% of a
 * community's files live in the same directory, label it after that directory;
 * otherwise fall back to `Community <id>`.
 */
export function deriveCommunityLabels(
  communityFiles: ReadonlyMap<number, readonly string[]>,
): Map<number, string> {
  const candidates = new Map<number, string>();
  const labelCounts = new Map<string, number>();

  for (const [cid, files] of communityFiles.entries()) {
    const dirCounts = new Map<string, number>();
    for (const filePath of files) {
      const slash = filePath.lastIndexOf('/');
      const dir = slash >= 0 ? filePath.slice(0, slash) : '(root)';
      dirCounts.set(dir, (dirCounts.get(dir) ?? 0) + 1);
    }
    let bestDir: string | null = null;
    let bestCount = 0;
    for (const [dir, count] of dirCounts.entries()) {
      if (
        count > bestCount ||
        (count === bestCount && bestDir !== null && dir.localeCompare(bestDir) < 0)
      ) {
        bestDir = dir;
        bestCount = count;
      }
    }
    if (bestDir && files.length > 0 && bestCount / files.length >= 0.6) {
      candidates.set(cid, bestDir);
      labelCounts.set(bestDir, (labelCounts.get(bestDir) ?? 0) + 1);
    }
  }

  const seenLabel = new Map<string, number>();
  const labels = new Map<number, string>();
  const sortedIds = [...communityFiles.keys()].sort((a, b) => a - b);

  for (const cid of sortedIds) {
    const base = candidates.get(cid);
    if (!base) {
      labels.set(cid, `Community ${cid}`);
      continue;
    }
    const total = labelCounts.get(base) ?? 0;
    if (total <= 1) {
      labels.set(cid, base);
    } else {
      const idx = (seenLabel.get(base) ?? 0) + 1;
      seenLabel.set(base, idx);
      labels.set(cid, `${base} #${idx}`);
    }
  }

  return labels;
}

/** List built-in lenses (plus any future custom AI schemes) for the Legend switcher. */
export function listCommunityLenses(
  options: {
    readonly isGitRepo: boolean;
    readonly customLenses?: readonly CommunityLensDescriptor[];
  },
): readonly CommunityLensDescriptor[] {
  const builtins: CommunityLensDescriptor[] = [
    {
      id: 'coupling',
      label: 'Coupling',
      kind: 'builtin',
      scale: 'categorical',
      description: 'Leiden clusters by cross-file dependency density',
      available: true,
    },
    {
      id: 'role',
      label: 'Role',
      kind: 'builtin',
      scale: 'categorical',
      description: 'Structural topology: entrypoints, hubs, connectors, leaves, orphans',
      available: true,
    },
    {
      id: 'recency',
      label: 'Recency',
      kind: 'builtin',
      scale: 'heatmap',
      description: 'Thermal heatmap by last Git modification time',
      available: options.isGitRepo,
      ...(options.isGitRepo ? {} : { unavailableReason: 'Recency requires a Git repository.' }),
    },
    {
      id: 'off',
      label: 'Off',
      kind: 'builtin',
      scale: 'monochrome',
      description: 'Neutral monochrome markers so wires stand out cleanly',
      available: true,
    },
  ];
  return options.customLenses && options.customLenses.length > 0
    ? [...builtins, ...options.customLenses]
    : builtins;
}

/** Collect every pin in a ProjectedGraph in deterministic rail/section order. */
function collectAllPins(graph: ProjectedGraph): BreadboardPin[] {
  const pins: BreadboardPin[] = [];
  for (const rail of graph.rails) {
    for (const section of rail.sections) {
      for (const pin of section.pins) pins.push(pin);
    }
  }
  return pins;
}

/** Format a non-negative duration in seconds into a compact human age token. */
export function formatRecencyAge(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return '< 1m';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`;
  if (s < 86_400) return `${Math.max(1, Math.round(s / 3600))}h`;
  if (s < 86_400 * 14) return `${Math.max(1, Math.round(s / 86_400))}d`;
  if (s < 86_400 * 60) return `${Math.max(1, Math.round(s / (86_400 * 7)))}w`;
  if (s < 86_400 * 365) return `${Math.max(1, Math.round(s / (86_400 * 30)))}mo`;
  const years = s / (86_400 * 365);
  return `${years.toFixed(1).replace(/\.0$/, '')}y`;
}

function formatShortUtcDate(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const month = months[d.getUTCMonth()] ?? 'Jan';
  return `${month} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

export function formatRecencyBandLabel(
  newestAgeSec: number,
  oldestAgeSec: number,
  bandIndex: number,
  bandCount: number,
): string {
  const newest = formatRecencyAge(newestAgeSec);
  const oldest = formatRecencyAge(oldestAgeSec);
  if (bandCount <= 1) {
    return oldest.startsWith('<') ? oldest : `≤ ${oldest}`;
  }
  if (bandIndex === 0) {
    return oldest.startsWith('<') ? oldest : `≤ ${oldest}`;
  }
  if (newest === oldest) {
    return newest.startsWith('<') ? newest : `~${newest}`;
  }
  return `${newest} – ${oldest}`;
}

interface TimestampGroup {
  readonly ts: number;
  readonly pins: BreadboardPin[];
}

/**
 * Partition descending timestamp groups into `k` contiguous non-empty bands
 * minimizing file-count imbalance, without ever splitting files that share the
 * exact same commit timestamp.
 */
function partitionTimestampGroups(
  groups: readonly TimestampGroup[],
  requestedBands: number,
): TimestampGroup[][] {
  const g = groups.length;
  if (g === 0) return [];
  const k = Math.min(Math.max(1, requestedBands), g);
  if (k === 1) return [[...groups]];
  if (k === g) return groups.map((group) => [group]);

  const prefix = new Int32Array(g + 1);
  for (let i = 0; i < g; i += 1) {
    prefix[i + 1] = prefix[i]! + groups[i]!.pins.length;
  }
  const total = prefix[g]!;
  const target = total / k;

  // Exact DP for typical repo histories (<= 250 distinct commit timestamps).
  if (g <= 250) {
    const dp = Array.from({ length: k + 1 }, () => new Float64Array(g + 1).fill(Infinity));
    const cut = Array.from({ length: k + 1 }, () => new Int32Array(g + 1).fill(-1));
    dp[0]![0] = 0;

    for (let b = 1; b <= k; b += 1) {
      const minI = b;
      const maxI = g - (k - b);
      for (let i = minI; i <= maxI; i += 1) {
        let bestCost = Infinity;
        let bestPrev = -1;
        for (let prev = b - 1; prev < i; prev += 1) {
          const prevCost = dp[b - 1]![prev]!;
          if (!Number.isFinite(prevCost)) continue;
          const count = prefix[i]! - prefix[prev]!;
          const diff = count - target;
          const cost = prevCost + diff * diff;
          if (cost < bestCost - 1e-9) {
            bestCost = cost;
            bestPrev = prev;
          }
        }
        dp[b]![i] = bestCost;
        cut[b]![i] = bestPrev;
      }
    }

    const bands: TimestampGroup[][] = [];
    let end = g;
    for (let b = k; b >= 1; b -= 1) {
      const start = cut[b]![end]!;
      bands.push(groups.slice(Math.max(0, start), end));
      end = Math.max(0, start);
    }
    bands.reverse();
    return bands;
  }

  // Linear fallback for very large histories (> 250 distinct timestamps).
  const bands: TimestampGroup[][] = [];
  let start = 0;
  for (let b = 0; b < k; b += 1) {
    if (b === k - 1) {
      bands.push(groups.slice(start));
      break;
    }
    const maxEnd = g - (k - 1 - b);
    const idealCumulative = ((b + 1) * total) / k;
    let bestEnd = start + 1;
    let bestDelta = Math.abs(prefix[bestEnd]! - idealCumulative);
    for (let end = start + 2; end <= maxEnd; end += 1) {
      const delta = Math.abs(prefix[end]! - idealCumulative);
      if (delta <= bestDelta) {
        bestDelta = delta;
        bestEnd = end;
      } else if (prefix[end]! > idealCumulative) {
        break;
      }
    }
    bands.push(groups.slice(start, bestEnd));
    start = bestEnd;
  }
  return bands;
}

function evaluateCouplingLens(
  graph: ProjectedGraph,
  pins: readonly BreadboardPin[],
  resolution: number,
): EvaluatedCommunityLens {
  const effectiveResolution = clampCouplingResolution(resolution);
  const fileCommunity = detectCommunities(
    pins.map((pin) => pin.id),
    graph.edges.map((edge) => ({ source: edge.source, target: edge.target, weight: edge.weight })),
    effectiveResolution,
  );

  const communityFilePaths = new Map<number, string[]>();
  const communitySymbolCounts = new Map<number, number>();
  const pinCommunity = new Map<string, number | null>();
  const pinColor = new Map<string, string>();
  let unclusteredCount = 0;

  for (const pin of pins) {
    const cid = fileCommunity.get(pin.id) ?? null;
    pinCommunity.set(pin.id, cid);
    pinColor.set(pin.id, communityColor(cid));
    if (cid === null) {
      unclusteredCount += 1;
    } else {
      let list = communityFilePaths.get(cid);
      if (!list) {
        list = [];
        communityFilePaths.set(cid, list);
      }
      list.push(pin.filePath);
      communitySymbolCounts.set(cid, (communitySymbolCounts.get(cid) ?? 0) + pin.symbolCount);
    }
  }

  const labels = deriveCommunityLabels(communityFilePaths);
  const communities: BreadboardCommunity[] = [...communityFilePaths.keys()]
    .sort((a, b) => a - b)
    .map((id) => ({
      id,
      label: labels.get(id) ?? `Community ${id}`,
      color: communityColor(id),
      fileCount: communityFilePaths.get(id)?.length ?? 0,
      symbolCount: communitySymbolCounts.get(id) ?? 0,
    }));

  return {
    lensId: 'coupling',
    label: 'Coupling',
    scale: 'categorical',
    communities,
    pinCommunity,
    pinColor,
    unclusteredCount,
    unclusteredLabel: 'Unclustered',
    showUnclusteredInLegend: unclusteredCount > 0,
    meta: `Leiden · γ = ${effectiveResolution.toFixed(1)}`,
  };
}

interface RoleDef {
  readonly id: number;
  readonly label: string;
  readonly color: string;
  readonly description: string;
}

const ROLE_DEFS: readonly RoleDef[] = [
  {
    id: 0,
    label: 'Entrypoint',
    color: '#59A14F',
    description: 'No incoming wires — top-level caller or entry',
  },
  {
    id: 1,
    label: 'Hub',
    color: '#E15759',
    description: 'High-connectivity central coordinator',
  },
  {
    id: 2,
    label: 'Connector',
    color: '#4E79A7',
    description: 'Middle layer with both incoming and outgoing wires',
  },
  {
    id: 3,
    label: 'Leaf',
    color: '#76B7B2',
    description: 'Foundational utility or types with incoming wires only',
  },
  {
    id: 4,
    label: 'Orphan',
    color: UNCLUSTERED_COLOR,
    description: 'Disconnected file with no file-level wires',
  },
];

function evaluateRoleLens(pins: readonly BreadboardPin[]): EvaluatedCommunityLens {
  // Determine Hub threshold from non-entry connected files (85th percentile, floor 4).
  const candidateDegrees = pins
    .filter((pin) => pin.inDegree > 0 && pin.totalDegree > 0)
    .map((pin) => pin.totalDegree)
    .sort((a, b) => a - b);

  let hubThreshold = Infinity;
  if (candidateDegrees.length >= 3) {
    const p85Index = Math.min(
      candidateDegrees.length - 1,
      Math.floor((candidateDegrees.length - 1) * 0.85),
    );
    hubThreshold = Math.max(4, candidateDegrees[p85Index]!);
  } else if (candidateDegrees.length > 0) {
    hubThreshold = 4;
  }

  const fileCounts = new Map<number, number>();
  const symbolCounts = new Map<number, number>();
  const pinCommunity = new Map<string, number | null>();
  const pinColor = new Map<string, string>();

  for (const pin of pins) {
    let roleId: number;
    if (pin.totalDegree === 0) {
      roleId = 4; // Orphan
    } else if (pin.inDegree === 0) {
      roleId = 0; // Entrypoint
    } else if (pin.totalDegree >= hubThreshold) {
      roleId = 1; // Hub
    } else if (pin.outDegree > 0) {
      roleId = 2; // Connector
    } else {
      roleId = 3; // Leaf
    }

    const def = ROLE_DEFS[roleId]!;
    pinCommunity.set(pin.id, def.id);
    pinColor.set(pin.id, def.color);
    fileCounts.set(def.id, (fileCounts.get(def.id) ?? 0) + 1);
    symbolCounts.set(def.id, (symbolCounts.get(def.id) ?? 0) + pin.symbolCount);
  }

  const communities: BreadboardCommunity[] = [];
  for (const def of ROLE_DEFS) {
    const fileCount = fileCounts.get(def.id) ?? 0;
    if (fileCount === 0) continue;
    communities.push({
      id: def.id,
      label: def.label,
      color: def.color,
      fileCount,
      symbolCount: symbolCounts.get(def.id) ?? 0,
      description: def.description,
    });
  }

  return {
    lensId: 'role',
    label: 'Role',
    scale: 'categorical',
    communities,
    pinCommunity,
    pinColor,
    unclusteredCount: 0,
    unclusteredLabel: 'Unassigned',
    showUnclusteredInLegend: false,
    meta: 'Topology by wire direction & degree',
  };
}

function evaluateRecencyLens(
  pins: readonly BreadboardPin[],
  requestedBands: number,
  recency: WorkspaceGitRecencyResponse | null | undefined,
): EvaluatedCommunityLens {
  const bandsCount = clampRecencyBands(requestedBands);
  const pinCommunity = new Map<string, number | null>();
  const pinColor = new Map<string, string>();

  if (!recency || !recency.isGitRepo || recency.error) {
    for (const pin of pins) {
      pinCommunity.set(pin.id, null);
      pinColor.set(pin.id, UNCLUSTERED_COLOR);
    }
    return {
      lensId: 'recency',
      label: 'Recency',
      scale: 'heatmap',
      communities: [],
      pinCommunity,
      pinColor,
      unclusteredCount: pins.length,
      unclusteredLabel: 'No git history',
      showUnclusteredInLegend: false,
      meta: recency?.error ? 'Git recency unavailable' : 'Loading git history…',
    };
  }

  const dirtySet = new Set<string>(recency.dirtyPaths);
  const uncommittedPins: BreadboardPin[] = [];
  const committedByTs = new Map<number, BreadboardPin[]>();
  const unknownPins: BreadboardPin[] = [];

  for (const pin of pins) {
    if (dirtySet.has(pin.filePath)) {
      uncommittedPins.push(pin);
      continue;
    }
    const ts = recency.lastModifiedByPath[pin.filePath];
    if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
      let bucket = committedByTs.get(ts);
      if (!bucket) {
        bucket = [];
        committedByTs.set(ts, bucket);
      }
      bucket.push(pin);
    } else {
      unknownPins.push(pin);
    }
  }

  const groups: TimestampGroup[] = [...committedByTs.entries()]
    .sort(([a], [b]) => b - a)
    .map(([ts, groupPins]) => ({ ts, pins: groupPins }));

  const bands = partitionTimestampGroups(groups, bandsCount);
  const colors = recencyBandColors(bands.length || 1);
  const nowSec = Math.max(recency.fetchedAt, groups[0]?.ts ?? recency.fetchedAt);

  const communities: BreadboardCommunity[] = [];
  let nextId = 0;

  if (uncommittedPins.length > 0) {
    const id = nextId;
    nextId += 1;
    let symbolCount = 0;
    for (const pin of uncommittedPins) {
      pinCommunity.set(pin.id, id);
      pinColor.set(pin.id, RECENCY_UNCOMMITTED_COLOR);
      symbolCount += pin.symbolCount;
    }
    communities.push({
      id,
      label: 'Uncommitted',
      color: RECENCY_UNCOMMITTED_COLOR,
      fileCount: uncommittedPins.length,
      symbolCount,
      description: 'Modified, staged, or untracked in the working tree',
    });
  }

  const rawBandMeta = bands.map((bandGroups, index) => {
    const newestTs = bandGroups[0]!.ts;
    const oldestTs = bandGroups[bandGroups.length - 1]!.ts;
    const newestAge = Math.max(0, nowSec - newestTs);
    const oldestAge = Math.max(0, nowSec - oldestTs);
    const label = formatRecencyBandLabel(newestAge, oldestAge, index, bands.length);
    const newestDate = formatShortUtcDate(newestTs);
    const oldestDate = formatShortUtcDate(oldestTs);
    const description =
      newestDate === oldestDate
        ? `Last committed ${newestDate}`
        : `Last committed ${oldestDate} – ${newestDate}`;
    return { bandGroups, label, description, color: colors[index] ?? UNCLUSTERED_COLOR };
  });

  // Disambiguate rare duplicate formatted labels (e.g. two distinct commits rounding to `~3d`).
  const labelTotals = new Map<string, number>();
  for (const item of rawBandMeta) {
    labelTotals.set(item.label, (labelTotals.get(item.label) ?? 0) + 1);
  }
  const labelSeen = new Map<string, number>();

  for (const item of rawBandMeta) {
    const id = nextId;
    nextId += 1;
    let fileCount = 0;
    let symbolCount = 0;
    for (const group of item.bandGroups) {
      for (const pin of group.pins) {
        pinCommunity.set(pin.id, id);
        pinColor.set(pin.id, item.color);
        fileCount += 1;
        symbolCount += pin.symbolCount;
      }
    }
    let label = item.label;
    if ((labelTotals.get(label) ?? 0) > 1) {
      const idx = (labelSeen.get(label) ?? 0) + 1;
      labelSeen.set(label, idx);
      label = `${label} (#${idx})`;
    }
    communities.push({
      id,
      label,
      color: item.color,
      fileCount,
      symbolCount,
      description: item.description,
    });
  }

  for (const pin of unknownPins) {
    pinCommunity.set(pin.id, null);
    pinColor.set(pin.id, UNCLUSTERED_COLOR);
  }

  const bandNote =
    bands.length === 0
      ? 'No committed files yet'
      : `${bands.length} ${bands.length === 1 ? 'timeframe' : 'timeframes'}`;

  return {
    lensId: 'recency',
    label: 'Recency',
    scale: 'heatmap',
    communities,
    pinCommunity,
    pinColor,
    unclusteredCount: unknownPins.length,
    unclusteredLabel: 'No git history',
    showUnclusteredInLegend: unknownPins.length > 0,
    meta: recency.truncated ? `${bandNote} · recent history` : bandNote,
  };
}

function evaluateOffLens(pins: readonly BreadboardPin[]): EvaluatedCommunityLens {
  const pinCommunity = new Map<string, number | null>();
  const pinColor = new Map<string, string>();
  for (const pin of pins) {
    pinCommunity.set(pin.id, null);
    pinColor.set(pin.id, UNCLUSTERED_COLOR);
  }
  return {
    lensId: 'off',
    label: 'Off',
    scale: 'monochrome',
    communities: [],
    pinCommunity,
    pinColor,
    unclusteredCount: pins.length,
    unclusteredLabel: 'Monochrome',
    showUnclusteredInLegend: false,
    meta: 'Community colors hidden',
  };
}

function evaluateCustomSchemeLens(
  pins: readonly BreadboardPin[],
  scheme: CustomCommunityScheme,
): EvaluatedCommunityLens {
  const indexByKey = new Map<string, number>();
  scheme.communities.forEach((def, idx) => indexByKey.set(def.key, idx));

  const fallbackIdx =
    scheme.fallbackCommunity && indexByKey.has(scheme.fallbackCommunity)
      ? indexByKey.get(scheme.fallbackCommunity)!
      : null;

  const fileCounts = new Map<number, number>();
  const symbolCounts = new Map<number, number>();
  const pinCommunity = new Map<string, number | null>();
  const pinColor = new Map<string, string>();
  let unassignedCount = 0;

  for (const pin of pins) {
    const assignedKey = scheme.assignments[pin.filePath];
    let cid: number | null =
      assignedKey !== undefined && indexByKey.has(assignedKey)
        ? indexByKey.get(assignedKey)!
        : fallbackIdx;

    if (cid === null) {
      unassignedCount += 1;
      pinCommunity.set(pin.id, null);
      pinColor.set(pin.id, UNCLUSTERED_COLOR);
    } else {
      const def = scheme.communities[cid]!;
      pinCommunity.set(pin.id, cid);
      pinColor.set(pin.id, def.color);
      fileCounts.set(cid, (fileCounts.get(cid) ?? 0) + 1);
      symbolCounts.set(cid, (symbolCounts.get(cid) ?? 0) + pin.symbolCount);
    }
  }

  const communities: BreadboardCommunity[] = scheme.communities.map((def, idx) => ({
    id: idx,
    label: def.label,
    color: def.color,
    fileCount: fileCounts.get(idx) ?? 0,
    symbolCount: symbolCounts.get(idx) ?? 0,
    ...(def.description ? { description: def.description } : {}),
  }));

  const count = scheme.communities.length;
  return {
    lensId: customLensId(scheme.id),
    label: scheme.name,
    scale: 'categorical',
    communities,
    pinCommunity,
    pinColor,
    unclusteredCount: unassignedCount,
    unclusteredLabel: 'Unassigned',
    showUnclusteredInLegend: unassignedCount > 0,
    meta: `Custom · ${count} ${count === 1 ? 'group' : 'groups'}`,
  };
}

/**
 * Compute drift between a saved custom scheme's snapshot and the current
 * workspace graph + Git HEAD so the Legend can flag stale schemes honestly.
 */
export function computeCustomSchemeStaleness(
  scheme: CustomCommunityScheme,
  graph: ProjectedGraph,
  headCommit: string | null = null,
): CustomSchemeStaleness {
  const pins = collectAllPins(graph);
  const currentFiles = pins.map((pin) => pin.filePath).sort((a, b) => a.localeCompare(b));
  const currentSet = new Set(currentFiles);

  const baselineFiles =
    scheme.sourceFiles.length > 0 ? scheme.sourceFiles : Object.keys(scheme.assignments);
  const baselineSet = new Set(baselineFiles);

  const newFiles = currentFiles.filter((filePath) => !baselineSet.has(filePath));
  const removedFiles = [...baselineSet]
    .filter((filePath) => !currentSet.has(filePath))
    .sort((a, b) => a.localeCompare(b));

  const validKeys = new Set(scheme.communities.map((def) => def.key));
  const hasValidFallback = Boolean(scheme.fallbackCommunity && validKeys.has(scheme.fallbackCommunity));
  const unassignedFiles = hasValidFallback
    ? []
    : currentFiles.filter((filePath) => {
        const key = scheme.assignments[filePath];
        return key === undefined || !validKeys.has(key);
      });

  const commitChanged = Boolean(
    headCommit && scheme.sourceCommit && headCommit !== scheme.sourceCommit,
  );
  const indexChanged = Boolean(
    graph.builtAt && scheme.sourceIndexedAt && graph.builtAt !== scheme.sourceIndexedAt,
  );

  const isStale =
    newFiles.length > 0 || removedFiles.length > 0 || commitChanged || indexChanged;

  const parts: string[] = [];
  if (newFiles.length > 0) {
    parts.push(`${newFiles.length} new ${newFiles.length === 1 ? 'file' : 'files'}`);
  }
  if (removedFiles.length > 0) {
    parts.push(`${removedFiles.length} removed`);
  }
  if (commitChanged) {
    parts.push('new commits');
  } else if (indexChanged && parts.length === 0) {
    parts.push('index updated');
  }

  return {
    isStale,
    newFiles,
    removedFiles,
    unassignedFiles,
    commitChanged,
    indexChanged,
    reason: parts.length > 0 ? parts.slice(0, 2).join(' · ') : null,
  };
}

const REFRESH_PROMPT_FILE_CAP = 15;

function formatFileSnippet(files: readonly string[]): string {
  if (files.length <= REFRESH_PROMPT_FILE_CAP) return files.join(', ');
  const head = files.slice(0, REFRESH_PROMPT_FILE_CAP).join(', ');
  return `${head} (+${files.length - REFRESH_PROMPT_FILE_CAP} more)`;
}

/**
 * Build a concise, self-contained prompt that tells the session AI agent to
 * refresh an existing custom community scheme in place without retyping it.
 */
export function buildRefreshSchemePrompt(
  scheme: CustomCommunityScheme,
  staleness: CustomSchemeStaleness | null,
): string {
  const lines: string[] = [
    `Refresh the Breadboard custom community scheme "${scheme.name}" (id: "${scheme.id}").`,
    '',
    'Original instructions:',
    scheme.prompt.trim(),
  ];

  if (staleness?.isStale) {
    lines.push('', `Changes detected since last save: ${staleness.reason ?? 'graph updated'}.`);
    if (staleness.newFiles.length > 0) {
      lines.push(`New files: ${formatFileSnippet(staleness.newFiles)}`);
    }
    if (staleness.removedFiles.length > 0) {
      lines.push(`Removed files: ${formatFileSnippet(staleness.removedFiles)}`);
    }
  }

  lines.push(
    '',
    `Please inspect the current codebase using \`breadboard_graph_summary\` (plus any git or file tools needed) and update this scheme in place by calling \`breadboard_save_community_scheme\` with id "${scheme.id}".`,
  );

  return lines.join('\n');
}

/**
 * Evaluate the active community lens (built-in or saved custom scheme) over a
 * Map `ProjectedGraph`.
 *
 * Pure and fast (< 2ms on typical workspaces), so resolution / band-count
 * adjustments and lens switching update live without re-indexing CBM.
 */
export function evaluateCommunityLens(
  graph: ProjectedGraph,
  preference: Partial<BreadboardLensPreference> | null | undefined,
  recency?: WorkspaceGitRecencyResponse | null,
  customSchemes?: readonly CustomCommunityScheme[] | null,
): EvaluatedCommunityLens {
  const normalized = normalizeLensPreference(preference);
  const pins = collectAllPins(graph);

  const customId = parseCustomLensId(normalized.lensId);
  if (customId !== null) {
    const scheme = customSchemes?.find((entry) => entry.id === customId);
    if (scheme) return evaluateCustomSchemeLens(pins, scheme);
    // Custom scheme vanished or has not loaded yet -> fall back cleanly to Coupling.
    return evaluateCouplingLens(graph, pins, normalized.couplingResolution);
  }

  switch (normalized.lensId) {
    case 'role':
      return evaluateRoleLens(pins);
    case 'recency':
      return evaluateRecencyLens(pins, normalized.recencyBands, recency);
    case 'off':
      return evaluateOffLens(pins);
    case 'coupling':
    default:
      return evaluateCouplingLens(graph, pins, normalized.couplingResolution);
  }
}

/**
 * Project an evaluated community lens onto a `ProjectedGraph`, updating pin and
 * symbol communities, pin colors, and `graph.communities` while preserving all
 * rails, sections, edges, degrees, and layout identities.
 */
export function applyCommunityLensToGraph(
  graph: ProjectedGraph,
  evaluated: EvaluatedCommunityLens,
): ProjectedGraph {
  const rails: BreadboardRail[] = graph.rails.map((rail) => ({
    ...rail,
    sections: rail.sections.map((section) => ({
      ...section,
      pins: section.pins.map((pin) => {
        const nextCommunity = evaluated.pinCommunity.get(pin.id) ?? null;
        const nextColor = evaluated.pinColor.get(pin.id) ?? UNCLUSTERED_COLOR;
        if (pin.community === nextCommunity && pin.communityColor === nextColor) {
          return pin;
        }
        return {
          ...pin,
          community: nextCommunity,
          communityColor: nextColor,
          symbols: pin.symbols.map((symbol) =>
            symbol.community === nextCommunity ? symbol : { ...symbol, community: nextCommunity },
          ),
        };
      }),
    })),
  }));

  return {
    ...graph,
    rails,
    communities: evaluated.communities,
    stats: {
      ...graph.stats,
      communityCount: evaluated.communities.length,
    },
  };
}

/**
 * Build Legend rows for the active lens, optionally scoped to the currently
 * visible Focus-mode pins while keeping any currently isolated rows accessible.
 */
export function buildLegendItems(
  evaluated: EvaluatedCommunityLens,
  options: {
    readonly visiblePinIds?: ReadonlySet<string> | null;
    readonly isolatedKeys?: ReadonlySet<CommunityFilterKey>;
  } = {},
): readonly LegendCommunityItem[] {
  const visiblePinIds = options.visiblePinIds ?? null;
  const isolatedKeys = options.isolatedKeys;

  const visibleCounts = new Map<CommunityFilterKey, number>();
  if (visiblePinIds) {
    for (const [pinId, cid] of evaluated.pinCommunity.entries()) {
      if (!visiblePinIds.has(pinId)) continue;
      visibleCounts.set(cid, (visibleCounts.get(cid) ?? 0) + 1);
    }
  }

  const items: LegendCommunityItem[] = [];
  for (const community of evaluated.communities) {
    const visibleCount = visiblePinIds
      ? (visibleCounts.get(community.id) ?? 0)
      : community.fileCount;
    if (visiblePinIds && visibleCount === 0 && !isolatedKeys?.has(community.id)) {
      continue;
    }
    const isOrphanRole = evaluated.lensId === 'role' && community.id === 4;
    items.push({
      key: community.id,
      label: community.label,
      color: community.color,
      dashed: isOrphanRole,
      totalCount: community.fileCount,
      visibleCount,
      description: community.description,
    });
  }

  if (evaluated.showUnclusteredInLegend && evaluated.unclusteredCount > 0) {
    const visibleCount = visiblePinIds
      ? (visibleCounts.get(null) ?? 0)
      : evaluated.unclusteredCount;
    if (!visiblePinIds || visibleCount > 0 || isolatedKeys?.has(null)) {
      items.push({
        key: null,
        label: evaluated.unclusteredLabel,
        color: UNCLUSTERED_COLOR,
        dashed: true,
        totalCount: evaluated.unclusteredCount,
        visibleCount,
        description:
          evaluated.lensId === 'coupling'
            ? 'Orphan files with no file-level wires'
            : evaluated.lensId === 'recency'
              ? 'Files without matching Git commit history'
              : 'Files not assigned to a community in this scheme',
      });
    }
  }

  return items;
}

/** Human-readable community label for one pin under the active lens. */
export function resolvePinCommunityLabel(
  pin: Pick<BreadboardPin, 'community'>,
  communities: readonly BreadboardCommunity[],
  unclusteredLabel = 'Unclustered',
): string {
  if (pin.community === null) return unclusteredLabel;
  const match = communities.find((entry) => entry.id === pin.community);
  return match?.label ?? `Community ${pin.community}`;
}

/** Return an updated `BreadboardGraphUiState` storing `lens` sparsely (omitted when default). */
export function withLensPreference(
  state: BreadboardGraphUiState,
  nextPreference: Partial<BreadboardLensPreference>,
): BreadboardGraphUiState {
  const normalized = normalizeLensPreference(nextPreference);
  const current = normalizeLensPreference(state.lens);
  if (
    current.lensId === normalized.lensId &&
    current.couplingResolution === normalized.couplingResolution &&
    current.recencyBands === normalized.recencyBands &&
    Boolean(state.lens) === !isDefaultLensPreference(normalized)
  ) {
    return state;
  }
  if (isDefaultLensPreference(normalized)) {
    const { lens: _dropped, ...rest } = state;
    return rest;
  }
  return {
    ...state,
    lens: normalized,
  };
}
