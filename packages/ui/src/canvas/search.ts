import {
  symbolDisplayName,
  type BreadboardGraphUiState,
  type BreadboardPin,
  type BreadboardRail,
  type BreadboardSection,
  type BreadboardSymbol,
  type BreadboardSymbolEdge,
  type ProjectedGraph,
} from '@breadboard/core/shared';
import type { FocusSession } from './focus.js';
import {
  isPinVisible,
  isRailHidden,
  isSectionFoldable,
  isSectionFolded,
  nodeStateOf,
  setRailHidden,
  setSectionFolded,
  symbolStateOf,
  withNodeState,
  withSymbolState,
} from './layout.js';

export const MAX_SEARCH_RESULTS = 100;

export type SearchItemKind = 'folder' | 'file' | 'symbol';
export type SearchScopeFilter = 'all' | SearchItemKind;
export type SearchFolderRole = 'rail' | 'section';

export interface TextRange {
  readonly start: number;
  readonly end: number;
}

export interface TextMatch {
  readonly score: number;
  readonly ranges: readonly TextRange[];
}

export interface ParsedSearchQuery {
  readonly effectiveFilter: SearchScopeFilter;
  readonly prefixSymbolFilter: boolean;
  readonly needle: string;
  readonly tokens: readonly string[];
}

export interface SearchKindCounts {
  readonly all: number;
  readonly folder: number;
  readonly file: number;
  readonly symbol: number;
}

interface SearchMatchBase {
  readonly id: string;
  readonly kind: SearchItemKind;
  readonly railId: string;
  readonly label: string;
  readonly score: number;
  /** Matched ranges inside the primary dropdown display string. */
  readonly labelRanges: readonly TextRange[];
  /** True when the item currently sits behind a hidden rail, folded section, or collapsed parent. */
  readonly hidden: boolean;
}

export interface FolderSearchMatch extends SearchMatchBase {
  readonly kind: 'folder';
  readonly folderRole: SearchFolderRole;
  readonly sectionId: string | null;
  readonly fullPath: string;
  readonly fileCount: number;
}

export interface FileSearchMatch extends SearchMatchBase {
  readonly kind: 'file';
  readonly sectionId: string;
  readonly pinId: string;
  readonly pin: BreadboardPin;
  readonly parentPath: string;
  readonly parentPathRanges: readonly TextRange[];
}

export interface SymbolSearchMatch extends SearchMatchBase {
  readonly kind: 'symbol';
  readonly sectionId: string;
  readonly pinId: string;
  readonly symbolId: string;
  readonly pin: BreadboardPin;
  readonly symbol: BreadboardSymbol;
  readonly qualifiedName: string;
  readonly parentFileName: string;
  readonly parentFileRanges: readonly TextRange[];
  /** Owner symbol ids from outermost to immediate parent. */
  readonly ancestorSymbolIds: readonly string[];
}

export type SearchMatch = FolderSearchMatch | FileSearchMatch | SymbolSearchMatch;

export interface SearchFocusScope {
  readonly allowedPinIds: ReadonlySet<string>;
  /** When non-null (symbol Focus mode), restrict symbols to this set. */
  readonly allowedSymbolIds: ReadonlySet<string> | null;
}

export interface SearchResultSet {
  readonly needle: string;
  readonly effectiveFilter: SearchScopeFilter;
  readonly prefixSymbolFilter: boolean;
  readonly matches: readonly SearchMatch[];
  readonly totalMatches: number;
  readonly truncated: boolean;
  readonly counts: SearchKindCounts;
  readonly outsideFocusCount: number;
}

export interface SearchPeekState {
  readonly railId: string | null;
  readonly sectionKey: string | null;
  readonly pinId: string | null;
  readonly ownerSymbolIds: ReadonlySet<string>;
  readonly targetSymbolId: string | null;
}

export interface CanvasSearchHighlights {
  readonly activeKey: string | null;
  readonly needle: string;
  readonly matchedRailIds: ReadonlySet<string>;
  readonly matchedSectionKeys: ReadonlySet<string>;
  readonly matchedPinIds: ReadonlySet<string>;
  readonly matchedSymbolIds: ReadonlySet<string>;
  readonly pinsWithNestedMatches: ReadonlySet<string>;
  readonly hiddenRailMatchCounts: ReadonlyMap<string, number>;
  readonly foldedSectionMatchCounts: ReadonlyMap<string, number>;
  readonly collapsedPinMatchCounts: ReadonlyMap<string, number>;
  readonly collapsedOwnerMatchCounts: ReadonlyMap<string, number>;
}

const EMPTY_STRING_SET: ReadonlySet<string> = new Set();
const EMPTY_NUMBER_MAP: ReadonlyMap<string, number> = new Map();

export const EMPTY_SEARCH_PEEK: SearchPeekState = {
  railId: null,
  sectionKey: null,
  pinId: null,
  ownerSymbolIds: EMPTY_STRING_SET,
  targetSymbolId: null,
};

export const EMPTY_CANVAS_SEARCH_HIGHLIGHTS: CanvasSearchHighlights = {
  activeKey: null,
  needle: '',
  matchedRailIds: EMPTY_STRING_SET,
  matchedSectionKeys: EMPTY_STRING_SET,
  matchedPinIds: EMPTY_STRING_SET,
  matchedSymbolIds: EMPTY_STRING_SET,
  pinsWithNestedMatches: EMPTY_STRING_SET,
  hiddenRailMatchCounts: EMPTY_NUMBER_MAP,
  foldedSectionMatchCounts: EMPTY_NUMBER_MAP,
  collapsedPinMatchCounts: EMPTY_NUMBER_MAP,
  collapsedOwnerMatchCounts: EMPTY_NUMBER_MAP,
};

const EMPTY_COUNTS: SearchKindCounts = { all: 0, folder: 0, file: 0, symbol: 0 };

/** Canonical key for one subfolder section inside a rail. */
export function searchSectionKey(railId: string, sectionId: string): string {
  return JSON.stringify([railId, sectionId]);
}

export function railMatchId(railId: string): string {
  return `rail:${railId}`;
}

export function sectionMatchId(railId: string, sectionId: string): string {
  return `section:${searchSectionKey(railId, sectionId)}`;
}

export function fileMatchId(pinId: string): string {
  return `file:${pinId}`;
}

export function symbolMatchId(symbolId: string): string {
  return `symbol:${symbolId}`;
}

/** Parse raw input + active filter chip, recognizing leading `@` as a symbol filter shortcut. */
export function parseSearchQuery(
  rawQuery: string,
  explicitFilter: SearchScopeFilter = 'all',
): ParsedSearchQuery {
  const trimmed = rawQuery.trim();
  let effectiveFilter: SearchScopeFilter = explicitFilter;
  let prefixSymbolFilter = false;
  let needle = trimmed;

  if (explicitFilter === 'all' && trimmed.startsWith('@')) {
    effectiveFilter = 'symbol';
    prefixSymbolFilter = true;
    needle = trimmed.slice(1).trim();
  }

  const tokens = needle.length > 0 ? needle.split(/\s+/).filter(Boolean) : [];
  return { effectiveFilter, prefixSymbolFilter, needle, tokens };
}

/** Compact monospace kind tag for symbol rows in the search dropdown. */
export function symbolKindBadge(kind: string): string {
  const normalized = kind.trim().toLowerCase();
  switch (normalized) {
    case 'function':
    case 'func':
      return 'fn';
    case 'method':
      return 'mtd';
    case 'class':
      return 'cls';
    case 'interface':
      return 'ifc';
    case 'type':
    case 'type_alias':
    case 'typedef':
      return 'typ';
    case 'struct':
      return 'str';
    case 'enum':
      return 'enm';
    case 'trait':
      return 'trt';
    case 'module':
    case 'namespace':
    case 'package':
      return 'mod';
    case 'constructor':
      return 'new';
    case 'property':
    case 'field':
      return 'fld';
    case 'constant':
    case 'const':
      return 'cst';
    default:
      return normalized.slice(0, 3) || 'sym';
  }
}

function isSeparator(ch: string): boolean {
  return ch === '/' || ch === '\\' || ch === '-' || ch === '_' || ch === '.' || ch === ':' || ch === ' ';
}

function isUpper(ch: string): boolean {
  return ch >= 'A' && ch <= 'Z';
}

function isLower(ch: string): boolean {
  return ch >= 'a' && ch <= 'z';
}

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

function isWordBoundary(text: string, index: number): boolean {
  if (index <= 0) return true;
  const prev = text[index - 1]!;
  const curr = text[index]!;
  if (isSeparator(prev)) return true;
  if (isLower(prev) && isUpper(curr)) return true;
  if (isUpper(prev) && isUpper(curr) && index + 1 < text.length && isLower(text[index + 1]!)) {
    return true;
  }
  if ((isDigit(prev) && !isDigit(curr)) || (!isDigit(prev) && isDigit(curr))) return true;
  return false;
}

function mergeIndices(indices: readonly number[]): readonly TextRange[] {
  if (indices.length === 0) return [];
  const ranges: TextRange[] = [];
  let start = indices[0]!;
  let end = start + 1;
  for (let i = 1; i < indices.length; i += 1) {
    const idx = indices[i]!;
    if (idx === end) {
      end += 1;
    } else if (idx > end) {
      ranges.push({ start, end });
      start = idx;
      end = idx + 1;
    }
  }
  ranges.push({ start, end });
  return ranges;
}

export function mergeRanges(ranges: readonly TextRange[]): readonly TextRange[] {
  if (ranges.length <= 1) return ranges;
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: TextRange[] = [sorted[0]!];
  for (let i = 1; i < sorted.length; i += 1) {
    const current = sorted[i]!;
    const last = merged[merged.length - 1]!;
    if (current.start <= last.end) {
      if (current.end > last.end) {
        merged[merged.length - 1] = { start: last.start, end: current.end };
      }
    } else {
      merged.push(current);
    }
  }
  return merged;
}

function isSubsequence(lowerText: string, lowerQuery: string): boolean {
  let qi = 0;
  for (let ti = 0; ti < lowerText.length && qi < lowerQuery.length; ti += 1) {
    if (lowerText[ti] === lowerQuery[qi]) qi += 1;
  }
  return qi === lowerQuery.length;
}

function bestFuzzyMatch(text: string, lowerText: string, query: string, lowerQuery: string): TextMatch | null {
  const n = text.length;
  const m = query.length;
  if (m < 2 || n < m || !isSubsequence(lowerText, lowerQuery)) return null;

  // Bounded DP for optimal boundary/consecutive alignment; greedy fallback for huge labels.
  if (n > 180 || m > 48) {
    const indices: number[] = [];
    let qi = 0;
    let boundaryHits = 0;
    let consecutiveHits = 0;
    for (let ti = 0; ti < n && qi < m; ti += 1) {
      if (lowerText[ti] !== lowerQuery[qi]) continue;
      if (isWordBoundary(text, ti)) boundaryHits += 1;
      if (indices.length > 0 && indices[indices.length - 1] === ti - 1) consecutiveHits += 1;
      indices.push(ti);
      qi += 1;
    }
    if (boundaryHits === 0 || boundaryHits + consecutiveHits < Math.ceil(m / 2)) return null;
    const span = indices[m - 1]! - indices[0]! + 1;
    const score = Math.max(
      260,
      430 + boundaryHits * 16 + consecutiveHits * 12 - (span - m) * 2 - Math.min(40, n * 0.25),
    );
    return { score, ranges: mergeIndices(indices) };
  }

  const NEG = -1e9;
  const stride = n;
  const dp = new Float64Array(m * stride);
  const prevIdx = new Int16Array(m * stride);
  dp.fill(NEG);
  prevIdx.fill(-1);

  const boundary = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (isWordBoundary(text, i)) boundary[i] = 1;
  }

  // Row 0
  for (let ti = 0; ti < n; ti += 1) {
    if (lowerText[ti] !== lowerQuery[0]) continue;
    const bBonus = boundary[ti] ? 24 : 0;
    const cBonus = text[ti] === query[0] ? 4 : 0;
    dp[ti] = bBonus + cBonus - Math.min(20, ti * 0.6);
  }

  for (let qi = 1; qi < m; qi += 1) {
    const row = qi * stride;
    const prevRow = (qi - 1) * stride;
    let bestLinearAdjusted = NEG;
    let bestLinearPos = -1;
    let bestCappedVal = NEG;
    let bestCappedPos = -1;

    for (let ti = qi; ti < n; ti += 1) {
      // Predecessors with linear gap penalty (gap >= 1, strictly before ti - 1)
      if (ti - 2 >= qi - 1) {
        const candPos = ti - 2;
        const candVal = dp[prevRow + candPos]!;
        if (candVal > NEG / 2) {
          const adjusted = candVal + candPos * 2;
          if (adjusted > bestLinearAdjusted) {
            bestLinearAdjusted = adjusted;
            bestLinearPos = candPos;
          }
        }
      }
      // Predecessors whose gap has already reached the flat cap (gap >= 12)
      if (ti - 13 >= qi - 1) {
        const capPos = ti - 13;
        const capVal = dp[prevRow + capPos]!;
        if (capVal > bestCappedVal) {
          bestCappedVal = capVal;
          bestCappedPos = capPos;
        }
      }

      if (lowerText[ti] !== lowerQuery[qi]) continue;

      const bBonus = boundary[ti] ? 22 : 0;
      const cBonus = text[ti] === query[qi] ? 4 : 0;

      let best = NEG;
      let bestPrev = -1;

      // Option 1: consecutive match from ti - 1
      const consecPrev = dp[prevRow + (ti - 1)]!;
      if (consecPrev > NEG / 2) {
        const consecScore = consecPrev + 18 + bBonus + cBonus;
        if (consecScore > best) {
          best = consecScore;
          bestPrev = ti - 1;
        }
      }

      // Option 2: gapped match with linear gap penalty (capped at 24)
      if (bestLinearPos >= 0) {
        const gap = ti - bestLinearPos - 1;
        const gapPenalty = Math.min(24, gap * 2);
        const gappedScore = dp[prevRow + bestLinearPos]! - gapPenalty + bBonus + cBonus;
        if (gappedScore > best) {
          best = gappedScore;
          bestPrev = bestLinearPos;
        }
      }

      // Option 3: distant gapped match at flat max penalty (-24)
      if (bestCappedPos >= 0) {
        const cappedScore = bestCappedVal - 24 + bBonus + cBonus;
        if (cappedScore > best) {
          best = cappedScore;
          bestPrev = bestCappedPos;
        }
      }

      dp[row + ti] = best;
      prevIdx[row + ti] = bestPrev;
    }
  }

  let bestEndScore = NEG;
  let bestEndPos = -1;
  const lastRow = (m - 1) * stride;
  for (let ti = m - 1; ti < n; ti += 1) {
    const val = dp[lastRow + ti]!;
    if (val > bestEndScore) {
      bestEndScore = val;
      bestEndPos = ti;
    }
  }
  if (bestEndPos < 0 || bestEndScore <= NEG / 2) return null;

  const indices = new Array<number>(m);
  let pos = bestEndPos;
  for (let qi = m - 1; qi >= 0; qi -= 1) {
    indices[qi] = pos;
    pos = prevIdx[qi * stride + pos]!;
  }

  let boundaryHits = 0;
  let consecutiveHits = 0;
  for (let i = 0; i < m; i += 1) {
    if (boundary[indices[i]!]) boundaryHits += 1;
    if (i > 0 && indices[i]! === indices[i - 1]! + 1) consecutiveHits += 1;
  }

  // Reject noisy scattered subsequences with no boundary anchor or too few coherent hits.
  if (boundaryHits === 0 || boundaryHits + consecutiveHits < Math.ceil(m / 2)) {
    return null;
  }

  const span = indices[m - 1]! - indices[0]! + 1;
  const rawScore = 360 + bestEndScore - Math.min(60, (span - m) * 1.5) - Math.min(40, n * 0.35);
  return {
    score: Math.max(240, Math.min(550, Math.round(rawScore))),
    ranges: mergeIndices(indices),
  };
}

/**
 * Smart single-token match against one display string.
 *
 * Ranks exact > prefix > word/camelCase-boundary substring > substring > smart
 * boundary-anchored fuzzy subsequence, returning merged highlight ranges.
 */
export function matchText(text: string, query: string): TextMatch | null {
  if (!query || !text) return null;
  const lowerText = text.toLowerCase();
  const lowerQuery = query.toLowerCase();

  if (lowerText === lowerQuery) {
    const exactCaseBonus = text === query ? 15 : 0;
    return {
      score: 1000 + exactCaseBonus,
      ranges: [{ start: 0, end: text.length }],
    };
  }

  if (lowerText.startsWith(lowerQuery)) {
    const exactCaseBonus = text.startsWith(query) ? 10 : 0;
    const brevity = Math.max(0, 40 - (text.length - query.length) * 0.6);
    return {
      score: Math.round(860 + exactCaseBonus + brevity),
      ranges: [{ start: 0, end: query.length }],
    };
  }

  // Scan all contiguous occurrences to prefer a word/camelCase boundary match.
  let bestSubIdx = -1;
  let bestSubBoundary = false;
  let searchFrom = 0;
  while (searchFrom <= lowerText.length - lowerQuery.length) {
    const idx = lowerText.indexOf(lowerQuery, searchFrom);
    if (idx < 0) break;
    const atBoundary = isWordBoundary(text, idx);
    if (bestSubIdx < 0 || (atBoundary && !bestSubBoundary)) {
      bestSubIdx = idx;
      bestSubBoundary = atBoundary;
      if (atBoundary) break;
    }
    searchFrom = idx + 1;
  }

  if (bestSubIdx >= 0) {
    const exactCaseBonus = text.slice(bestSubIdx, bestSubIdx + query.length) === query ? 8 : 0;
    const positionPenalty = Math.min(50, bestSubIdx * 0.9);
    const lengthPenalty = Math.min(35, (text.length - query.length) * 0.35);
    const base = bestSubBoundary ? 760 : 620;
    return {
      score: Math.round(base + exactCaseBonus - positionPenalty - lengthPenalty),
      ranges: [{ start: bestSubIdx, end: bestSubIdx + query.length }],
    };
  }

  return bestFuzzyMatch(text, lowerText, query, lowerQuery);
}

/**
 * Compute highlight ranges for rendering `<mark>` spans inside any label text
 * (e.g. canvas pin names, symbol names, rail or section headers).
 */
export function highlightRanges(text: string, needle: string): readonly TextRange[] {
  const trimmed = needle.trim();
  if (!trimmed || !text) return [];
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length === 1) {
    return matchText(text, tokens[0]!)?.ranges ?? [];
  }
  const ranges: TextRange[] = [];
  for (const token of tokens) {
    const hit = matchText(text, token);
    if (hit) ranges.push(...hit.ranges);
  }
  return mergeRanges(ranges);
}

function railDisplayLabel(rail: Pick<BreadboardRail, 'id' | 'label'>): string {
  return rail.id === '(root)' ? 'root' : rail.label;
}

function sectionFullPath(rail: Pick<BreadboardRail, 'id' | 'label'>, section: Pick<BreadboardSection, 'label'>): string {
  return rail.id === '(root)' ? section.label : `${rail.label}/${section.label}`;
}

function sectionBaseName(sectionLabel: string): string {
  const slash = sectionLabel.lastIndexOf('/');
  return slash >= 0 ? sectionLabel.slice(slash + 1) : sectionLabel;
}

function parentDirectoryOf(filePath: string, railLabel: string): string {
  const slash = filePath.lastIndexOf('/');
  if (slash <= 0) return railLabel;
  return filePath.slice(0, slash);
}

function ancestorChainFor(
  symbol: BreadboardSymbol,
  pinSymbolsById: ReadonlyMap<string, BreadboardSymbol>,
): readonly string[] {
  if (!symbol.parentId) return [];
  const chain: string[] = [];
  const seen = new Set<string>([symbol.id]);
  let parentId: string | undefined = symbol.parentId;
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    chain.push(parentId);
    parentId = pinSymbolsById.get(parentId)?.parentId;
  }
  chain.reverse();
  return chain;
}

function isSymbolHiddenInState(
  state: BreadboardGraphUiState,
  pin: BreadboardPin,
  ancestorSymbolIds: readonly string[],
): boolean {
  if (!isPinVisible(state, pin)) return true;
  if (nodeStateOf(state, pin.id) !== 'expanded') return true;
  for (const ownerId of ancestorSymbolIds) {
    if (symbolStateOf(state, ownerId) !== 'expanded') return true;
  }
  return false;
}

function scoreMultiTokenFields(
  tokens: readonly string[],
  primary: string,
  secondary: string | null,
): {
  readonly score: number;
  readonly primaryRanges: readonly TextRange[];
  readonly secondaryRanges: readonly TextRange[];
} | null {
  let totalScore = 0;
  let primaryHits = 0;
  const primaryRanges: TextRange[] = [];
  const secondaryRanges: TextRange[] = [];

  for (const token of tokens) {
    const pHit = matchText(primary, token);
    const sHit = secondary ? matchText(secondary, token) : null;
    if (!pHit && !sHit) return null;

    if (pHit && (!sHit || pHit.score + 60 >= sHit.score)) {
      totalScore += pHit.score + 60;
      primaryHits += 1;
      primaryRanges.push(...pHit.ranges);
    } else if (sHit) {
      totalScore += sHit.score;
      secondaryRanges.push(...sHit.ranges);
    }
  }

  const avg = Math.round(totalScore / tokens.length) + (primaryHits > 0 ? 30 : 0);
  return {
    score: avg,
    primaryRanges: mergeRanges(primaryRanges),
    secondaryRanges: mergeRanges(secondaryRanges),
  };
}

function scoreFolder(
  fullPath: string,
  baseName: string,
  tokens: readonly string[],
): { readonly score: number; readonly ranges: readonly TextRange[] } | null {
  if (tokens.length === 1) {
    const token = tokens[0]!;
    const baseHit = matchText(baseName, token);
    const fullHit = matchText(fullPath, token);
    if (!baseHit && !fullHit) return null;
    const baseScore = baseHit ? baseHit.score + 75 : -1;
    const fullScore = fullHit ? fullHit.score : -1;
    if (baseScore >= fullScore && baseHit) {
      const offset = fullPath.length - baseName.length;
      return {
        score: baseScore,
        ranges: baseHit.ranges.map((r) => ({ start: r.start + offset, end: r.end + offset })),
      };
    }
    return fullHit ? { score: fullScore, ranges: fullHit.ranges } : null;
  }

  const multi = scoreMultiTokenFields(tokens, fullPath, null);
  return multi ? { score: multi.score, ranges: multi.primaryRanges } : null;
}

function scoreFile(
  fileName: string,
  filePath: string,
  parentPath: string,
  tokens: readonly string[],
): {
  readonly score: number;
  readonly labelRanges: readonly TextRange[];
  readonly parentPathRanges: readonly TextRange[];
} | null {
  if (tokens.length === 1) {
    const token = tokens[0]!;
    const nameHit = matchText(fileName, token);
    const pathHit = matchText(filePath, token);
    if (!nameHit && !pathHit) return null;
    const nameScore = nameHit ? nameHit.score + 90 : -1;
    const pathScore = pathHit ? pathHit.score : -1;
    if (nameScore >= pathScore && nameHit) {
      return { score: nameScore, labelRanges: nameHit.ranges, parentPathRanges: [] };
    }
    if (!pathHit) return null;
    // Project path ranges onto parentPath and fileName segments.
    const slash = filePath.lastIndexOf('/');
    const fileStart = slash >= 0 ? slash + 1 : 0;
    const labelRanges: TextRange[] = [];
    const parentPathRanges: TextRange[] = [];
    for (const r of pathHit.ranges) {
      if (slash > 0 && r.start < slash) {
        parentPathRanges.push({ start: r.start, end: Math.min(r.end, slash) });
      }
      if (r.end > fileStart) {
        labelRanges.push({
          start: Math.max(0, r.start - fileStart),
          end: Math.min(fileName.length, r.end - fileStart),
        });
      }
    }
    return {
      score: pathScore,
      labelRanges: mergeRanges(labelRanges),
      parentPathRanges: mergeRanges(parentPathRanges),
    };
  }

  const multi = scoreMultiTokenFields(tokens, fileName, parentPath);
  if (!multi) return null;
  return {
    score: multi.score,
    labelRanges: multi.primaryRanges,
    parentPathRanges: multi.secondaryRanges,
  };
}

function scoreSymbol(
  symbol: BreadboardSymbol,
  qualifiedName: string,
  parentFileName: string,
  parentFilePath: string,
  tokens: readonly string[],
): {
  readonly score: number;
  readonly labelRanges: readonly TextRange[];
  readonly parentFileRanges: readonly TextRange[];
} | null {
  if (tokens.length === 1) {
    const token = tokens[0]!;
    const bareHit = matchText(symbol.label, token);
    const qualHit =
      qualifiedName !== symbol.label ? matchText(qualifiedName, token) : null;
    if (!bareHit && !qualHit) return null;

    const bareScore = bareHit ? bareHit.score + 85 : -1;
    const qualScore = qualHit ? qualHit.score + 35 : -1;
    if (bareScore >= qualScore && bareHit) {
      const offset = qualifiedName.length - symbol.label.length;
      return {
        score: bareScore,
        labelRanges: bareHit.ranges.map((r) => ({ start: r.start + offset, end: r.end + offset })),
        parentFileRanges: [],
      };
    }
    return qualHit
      ? { score: qualScore, labelRanges: qualHit.ranges, parentFileRanges: [] }
      : null;
  }

  // Multi-token queries can combine file/path context + symbol name (e.g. `ops exec`).
  const multi = scoreMultiTokenFields(tokens, qualifiedName, parentFilePath);
  if (!multi) return null;
  const fileStart = parentFilePath.lastIndexOf('/') + 1;
  const parentFileRanges: TextRange[] = [];
  for (const r of multi.secondaryRanges) {
    if (r.end > fileStart) {
      parentFileRanges.push({
        start: Math.max(0, r.start - fileStart),
        end: Math.min(parentFileName.length, r.end - fileStart),
      });
    }
  }
  return {
    score: multi.score,
    labelRanges: multi.primaryRanges,
    parentFileRanges: mergeRanges(parentFileRanges),
  };
}

function kindOrder(kind: SearchItemKind): number {
  if (kind === 'folder') return 0;
  if (kind === 'file') return 1;
  return 2;
}

function compareMatches(a: SearchMatch, b: SearchMatch): number {
  if (b.score !== a.score) return b.score - a.score;
  const kindDiff = kindOrder(a.kind) - kindOrder(b.kind);
  if (kindDiff !== 0) return kindDiff;
  const labelDiff = a.label.toLowerCase().localeCompare(b.label.toLowerCase());
  if (labelDiff !== 0) return labelDiff;
  return a.id.localeCompare(b.id);
}

/**
 * Compute all symbols belonging to a symbol-mode Focus slice, including
 * symbols inside currently collapsed connected files so Focus-scoped search
 * can still locate and peek them. Returns null in file-mode Focus (all symbols
 * inside focused files are searchable).
 */
export function focusedSliceSymbolIds(
  graph: ProjectedGraph | null,
  focusSession: FocusSession | null,
  symbolsById: ReadonlyMap<string, { readonly pin: BreadboardPin; readonly symbol: BreadboardSymbol }>,
): ReadonlySet<string> | null {
  if (!graph || !focusSession || focusSession.mode !== 'symbols') return null;

  const allowed = new Set<string>();
  const seedScopeIds = new Set<string>(focusSession.seedIds);

  const addWithAncestors = (symbolId: string) => {
    let current: string | undefined = symbolId;
    const seen = new Set<string>();
    while (current && !seen.has(current)) {
      seen.add(current);
      allowed.add(current);
      current = symbolsById.get(current)?.symbol.parentId;
    }
  };

  for (const seedId of focusSession.seedIds) {
    if (symbolsById.has(seedId)) addWithAncestors(seedId);
  }
  // Include direct members of owner-symbol seeds so owner-aggregated edges match.
  for (const [id, { symbol }] of symbolsById) {
    if (symbol.parentId && seedScopeIds.has(symbol.parentId)) {
      seedScopeIds.add(id);
      allowed.add(id);
    }
  }

  for (const edge of graph.symbolEdges) {
    const srcSeed = seedScopeIds.has(edge.source);
    const dstSeed = seedScopeIds.has(edge.target);
    if (!srcSeed && !dstSeed) continue;
    if (srcSeed && dstSeed) continue;
    if (symbolsById.has(edge.source)) addWithAncestors(edge.source);
    if (symbolsById.has(edge.target)) addWithAncestors(edge.target);
  }

  return allowed;
}

export interface SearchGraphParams {
  readonly graph: ProjectedGraph | null;
  readonly uiState: BreadboardGraphUiState;
  readonly query: string;
  readonly filter?: SearchScopeFilter;
  readonly scope?: SearchFocusScope | null;
  readonly maxResults?: number;
}

/**
 * Search folders (rails & subfolder sections), files (pins), and symbols across
 * a `ProjectedGraph`, optionally scoped to an active Focus slice.
 */
export function searchGraph({
  graph,
  uiState,
  query,
  filter = 'all',
  scope = null,
  maxResults = MAX_SEARCH_RESULTS,
}: SearchGraphParams): SearchResultSet {
  const parsed = parseSearchQuery(query, filter);
  if (!graph || parsed.tokens.length === 0) {
    return {
      needle: parsed.needle,
      effectiveFilter: parsed.effectiveFilter,
      prefixSymbolFilter: parsed.prefixSymbolFilter,
      matches: [],
      totalMatches: 0,
      truncated: false,
      counts: EMPTY_COUNTS,
      outsideFocusCount: 0,
    };
  }

  const scopedMatches: SearchMatch[] = [];
  let folderCount = 0;
  let fileCount = 0;
  let symbolCount = 0;
  let outsideFocusCount = 0;

  const includeKind = (kind: SearchItemKind) =>
    parsed.effectiveFilter === 'all' || parsed.effectiveFilter === kind;

  const recordMatch = (match: SearchMatch, inScope: boolean) => {
    if (!inScope) {
      if (includeKind(match.kind)) outsideFocusCount += 1;
      return;
    }
    if (match.kind === 'folder') folderCount += 1;
    else if (match.kind === 'file') fileCount += 1;
    else symbolCount += 1;

    if (includeKind(match.kind)) {
      scopedMatches.push(match);
    }
  };

  for (const rail of graph.rails) {
    const railHidden = isRailHidden(uiState, rail.id);
    const rLabel = railDisplayLabel(rail);

    let railInScope = scope === null;
    if (scope !== null) {
      outer: for (const section of rail.sections) {
        for (const pin of section.pins) {
          if (scope.allowedPinIds.has(pin.id)) {
            railInScope = true;
            break outer;
          }
        }
      }
    }

    const railHit = scoreFolder(rLabel, rLabel, parsed.tokens);
    if (railHit) {
      recordMatch(
        {
          id: railMatchId(rail.id),
          kind: 'folder',
          folderRole: 'rail',
          railId: rail.id,
          sectionId: null,
          label: rLabel,
          fullPath: rLabel,
          fileCount: rail.fileCount,
          score: railHit.score,
          labelRanges: railHit.ranges,
          hidden: railHidden,
        },
        railInScope,
      );
    }

    for (const section of rail.sections) {
      let sectionInScope = scope === null;
      if (scope !== null) {
        for (const pin of section.pins) {
          if (scope.allowedPinIds.has(pin.id)) {
            sectionInScope = true;
            break;
          }
        }
      }

      if (isSectionFoldable(section.id)) {
        const fullPath = sectionFullPath(rail, section);
        const baseName = sectionBaseName(section.label);
        const secHit = scoreFolder(fullPath, baseName, parsed.tokens);
        if (secHit) {
          recordMatch(
            {
              id: sectionMatchId(rail.id, section.id),
              kind: 'folder',
              folderRole: 'section',
              railId: rail.id,
              sectionId: section.id,
              label: fullPath,
              fullPath,
              fileCount: section.pins.length,
              score: secHit.score,
              labelRanges: secHit.ranges,
              hidden: railHidden || isSectionFolded(uiState, rail.id, section.id),
            },
            sectionInScope,
          );
        }
      }

      for (const pin of section.pins) {
        const pinInScope = scope === null || scope.allowedPinIds.has(pin.id);
        const parentPath = parentDirectoryOf(pin.filePath, rLabel);
        const fileHit = scoreFile(pin.fileName, pin.filePath, parentPath, parsed.tokens);
        if (fileHit) {
          recordMatch(
            {
              id: fileMatchId(pin.id),
              kind: 'file',
              railId: pin.railId,
              sectionId: pin.sectionId,
              pinId: pin.id,
              pin,
              label: pin.fileName,
              parentPath,
              score: fileHit.score,
              labelRanges: fileHit.labelRanges,
              parentPathRanges: fileHit.parentPathRanges,
              hidden: !isPinVisible(uiState, pin),
            },
            pinInScope,
          );
        }

        if (pin.symbols.length === 0) continue;
        const pinSymbolsById = new Map<string, BreadboardSymbol>();
        for (const symbol of pin.symbols) pinSymbolsById.set(symbol.id, symbol);

        for (const symbol of pin.symbols) {
          const symbolInScope =
            pinInScope && (scope === null || scope.allowedSymbolIds === null || scope.allowedSymbolIds.has(symbol.id));
          const qualifiedName = symbolDisplayName(symbol);
          const symHit = scoreSymbol(symbol, qualifiedName, pin.fileName, pin.filePath, parsed.tokens);
          if (!symHit) continue;
          const ancestorSymbolIds = ancestorChainFor(symbol, pinSymbolsById);
          recordMatch(
            {
              id: symbolMatchId(symbol.id),
              kind: 'symbol',
              railId: pin.railId,
              sectionId: pin.sectionId,
              pinId: pin.id,
              symbolId: symbol.id,
              pin,
              symbol,
              label: qualifiedName,
              qualifiedName,
              parentFileName: pin.fileName,
              score: symHit.score,
              labelRanges: symHit.labelRanges,
              parentFileRanges: symHit.parentFileRanges,
              ancestorSymbolIds,
              hidden: isSymbolHiddenInState(uiState, pin, ancestorSymbolIds),
            },
            symbolInScope,
          );
        }
      }
    }
  }

  scopedMatches.sort(compareMatches);
  const totalMatches = scopedMatches.length;
  const truncated = totalMatches > maxResults;
  const matches = truncated ? scopedMatches.slice(0, maxResults) : scopedMatches;

  return {
    needle: parsed.needle,
    effectiveFilter: parsed.effectiveFilter,
    prefixSymbolFilter: parsed.prefixSymbolFilter,
    matches,
    totalMatches,
    truncated,
    counts: {
      all: folderCount + fileCount + symbolCount,
      folder: folderCount,
      file: fileCount,
      symbol: symbolCount,
    },
    outsideFocusCount,
  };
}

/**
 * Layer an ephemeral peek for one active search cursor over persisted `uiState`.
 * Never mutates `uiState`; only records containers that were actually collapsed
 * or hidden so already-visible containers keep their normal appearance.
 */
export function applySearchPeek(
  uiState: BreadboardGraphUiState,
  match: SearchMatch | null,
): { readonly state: BreadboardGraphUiState; readonly peek: SearchPeekState } {
  if (!match) return { state: uiState, peek: EMPTY_SEARCH_PEEK };

  let next = uiState;
  let peekRailId: string | null = null;
  let peekSectionKey: string | null = null;
  let peekPinId: string | null = null;
  let peekOwnerIds: Set<string> | null = null;
  let targetSymbolId: string | null = null;

  if (isRailHidden(next, match.railId)) {
    next = setRailHidden(next, match.railId, false);
    peekRailId = match.railId;
  }

  const sectionId =
    match.kind === 'folder'
      ? match.folderRole === 'section'
        ? match.sectionId
        : null
      : match.sectionId;

  if (sectionId && isSectionFolded(next, match.railId, sectionId)) {
    next = setSectionFolded(next, match.railId, sectionId, false);
    peekSectionKey = searchSectionKey(match.railId, sectionId);
  }

  if (match.kind === 'symbol') {
    targetSymbolId = match.symbolId;
    if (nodeStateOf(next, match.pinId) !== 'expanded') {
      next = withNodeState(next, match.pinId, 'expanded');
      peekPinId = match.pinId;
    }
    for (const ownerId of match.ancestorSymbolIds) {
      if (symbolStateOf(next, ownerId) !== 'expanded') {
        next = withSymbolState(next, ownerId, 'expanded');
        if (!peekOwnerIds) peekOwnerIds = new Set<string>();
        peekOwnerIds.add(ownerId);
      }
    }
  }

  if (next === uiState && targetSymbolId === null) {
    return { state: uiState, peek: EMPTY_SEARCH_PEEK };
  }

  return {
    state: next,
    peek: {
      railId: peekRailId,
      sectionKey: peekSectionKey,
      pinId: peekPinId,
      ownerSymbolIds: peekOwnerIds ?? EMPTY_STRING_SET,
      targetSymbolId,
    },
  };
}

/** Persist the container reveals needed so a deliberately chosen search match stays visible. */
export function promoteSearchReveal(
  uiState: BreadboardGraphUiState,
  match: SearchMatch,
): BreadboardGraphUiState {
  let next = setRailHidden(uiState, match.railId, false);
  if (match.kind === 'folder') {
    if (match.folderRole === 'section' && match.sectionId) {
      next = setSectionFolded(next, match.railId, match.sectionId, false);
    }
    return next;
  }
  next = setSectionFolded(next, match.railId, match.sectionId, false);
  if (match.kind === 'symbol') {
    next = withNodeState(next, match.pinId, 'expanded');
    for (const ownerId of match.ancestorSymbolIds) {
      next = withSymbolState(next, ownerId, 'expanded');
    }
  }
  return next;
}

/** Persist revealing a pin's rail and section (used when clicking a peeked pin directly on canvas). */
export function promotePinReveal(
  uiState: BreadboardGraphUiState,
  pin: Pick<BreadboardPin, 'railId' | 'sectionId'>,
): BreadboardGraphUiState {
  let next = setRailHidden(uiState, pin.railId, false);
  next = setSectionFolded(next, pin.railId, pin.sectionId, false);
  return next;
}

/** Persist revealing a symbol's rail, section, parent file, and ancestor classes. */
export function promoteSymbolReveal(
  uiState: BreadboardGraphUiState,
  pin: Pick<BreadboardPin, 'id' | 'railId' | 'sectionId'>,
  symbol: Pick<BreadboardSymbol, 'id' | 'parentId'>,
  symbolsById: ReadonlyMap<string, { readonly pin: BreadboardPin; readonly symbol: BreadboardSymbol }>,
): BreadboardGraphUiState {
  let next = promotePinReveal(uiState, pin);
  next = withNodeState(next, pin.id, 'expanded');
  let parentId = symbol.parentId;
  const seen = new Set<string>([symbol.id]);
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    next = withSymbolState(next, parentId, 'expanded');
    parentId = symbolsById.get(parentId)?.symbol.parentId;
  }
  return next;
}

/** Step index circularly (`+1` for next, `-1` for previous). */
export function stepSearchIndex(current: number, total: number, delta: 1 | -1): number {
  if (total <= 0) return -1;
  if (current < 0 || current >= total) return delta > 0 ? 0 : total - 1;
  return (current + delta + total) % total;
}

export interface BlurEscapeCheck {
  /** True when the input blurred to a specific DOM node (e.g. Tab or clicking another control). */
  readonly hasRelatedTarget: boolean;
  /** True when the browser window still owns OS focus on the next tick. */
  readonly windowFocused: boolean;
  /** True when `document.activeElement` fell back to `body` or `null`. */
  readonly activeIsBodyOrNull: boolean;
  /** Milliseconds since the last pointerdown anywhere in the document. */
  readonly msSincePointerDown: number;
  /** True when our own UI intentionally handed off focus (e.g. Stage 1 <-> Stage 2). */
  readonly intentionalHandoff: boolean;
}

/**
 * Detect when an external keyboard extension (such as Vimium's InsertMode
 * `Escape` handler) swallowed the `Escape` `keydown` event and called `.blur()`
 * on our search input without any pointer click or window focus loss.
 */
export function isProgrammaticEscapeBlur(check: BlurEscapeCheck): boolean {
  if (check.intentionalHandoff) return false;
  if (check.hasRelatedTarget) return false;
  if (!check.windowFocused) return false;
  if (!check.activeIsBodyOrNull) return false;
  return check.msSincePointerDown > 150;
}

function incrementMap(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

/**
 * Project all active search matches onto visible canvas elements and collapsed
 * container badges (nearest visible ancestor for any hidden match).
 */
export function buildCanvasSearchHighlights(
  matches: readonly SearchMatch[],
  activeMatch: SearchMatch | null,
  needle: string,
  effectiveUiState: BreadboardGraphUiState,
  visibleSymbolIds: ReadonlySet<string>,
): CanvasSearchHighlights {
  if (matches.length === 0 || !needle) return EMPTY_CANVAS_SEARCH_HIGHLIGHTS;

  const matchedRailIds = new Set<string>();
  const matchedSectionKeys = new Set<string>();
  const matchedPinIds = new Set<string>();
  const matchedSymbolIds = new Set<string>();
  const pinsWithNestedMatches = new Set<string>();
  const hiddenRailMatchCounts = new Map<string, number>();
  const foldedSectionMatchCounts = new Map<string, number>();
  const collapsedPinMatchCounts = new Map<string, number>();
  const collapsedOwnerMatchCounts = new Map<string, number>();

  for (const match of matches) {
    const railHidden = isRailHidden(effectiveUiState, match.railId);

    if (match.kind === 'folder') {
      if (match.folderRole === 'rail') {
        if (railHidden) incrementMap(hiddenRailMatchCounts, match.railId);
        else matchedRailIds.add(match.railId);
      } else if (match.sectionId) {
        if (railHidden) incrementMap(hiddenRailMatchCounts, match.railId);
        else matchedSectionKeys.add(searchSectionKey(match.railId, match.sectionId));
      }
      continue;
    }

    if (railHidden) {
      incrementMap(hiddenRailMatchCounts, match.railId);
      continue;
    }

    const secFolded = isSectionFolded(effectiveUiState, match.railId, match.sectionId);
    if (secFolded) {
      incrementMap(foldedSectionMatchCounts, searchSectionKey(match.railId, match.sectionId));
      continue;
    }

    if (match.kind === 'file') {
      matchedPinIds.add(match.pinId);
      continue;
    }

    // Symbol match inside a visible rail & unfolded section
    pinsWithNestedMatches.add(match.pinId);
    if (visibleSymbolIds.has(match.symbolId)) {
      matchedSymbolIds.add(match.symbolId);
      continue;
    }

    // Nearest visible ancestor: an expanded file's visible collapsed owner symbol, else the pin.
    let landedOnOwner = false;
    for (let i = match.ancestorSymbolIds.length - 1; i >= 0; i -= 1) {
      const ownerId = match.ancestorSymbolIds[i]!;
      if (visibleSymbolIds.has(ownerId)) {
        incrementMap(collapsedOwnerMatchCounts, ownerId);
        landedOnOwner = true;
        break;
      }
    }
    if (!landedOnOwner) {
      incrementMap(collapsedPinMatchCounts, match.pinId);
    }
  }

  return {
    activeKey: activeMatch?.id ?? null,
    needle,
    matchedRailIds,
    matchedSectionKeys,
    matchedPinIds,
    matchedSymbolIds,
    pinsWithNestedMatches,
    hiddenRailMatchCounts,
    foldedSectionMatchCounts,
    collapsedPinMatchCounts,
    collapsedOwnerMatchCounts,
  };
}
