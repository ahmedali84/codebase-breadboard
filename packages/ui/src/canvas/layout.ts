import type {
  BreadboardGraphUiState,
  BreadboardNodeState,
  BreadboardPin,
  BreadboardRail,
  BreadboardSymbol,
  ProjectedGraph,
} from '@breadboard/core/shared';
import { summarizeDiffPins, type DiffSummary } from './diff.js';

/**
 * Presentation model for the breadboard canvas.
 *
 * The projection stays canonical and deterministic; this module layers the
 * user's node states and (later) manual order over it. It is DOM-free so the
 * expand, ordering and drag-reducer rules are unit tested with `bun test`.
 */

/** Maximum symbol rows rendered under an expanded pin. */
export const MAX_VISIBLE_SYMBOLS = 200;

/** Width of one file column and the gap between file columns inside a rail. */
export const RAIL_COLUMN_WIDTH = 190;
export const RAIL_COLUMN_GAP = 16;
export const MAX_RAIL_COLUMNS = 3;

export const HIDDEN_RAIL_ANCHOR_PREFIX = 'hidden-rail:';
export const HIDDEN_SECTION_ANCHOR_PREFIX = 'hidden-section:';
export const SYMBOL_ANCHOR_PREFIX = 'symbol:';

const EMPTY_SYMBOLS: readonly BreadboardSymbol[] = [];
const EMPTY_EXPANDED_SYMBOLS: ReadonlySet<string> = new Set();

export type NodeAction = 'expand' | 'collapse' | 'toggle';

export interface PinView {
  readonly pin: BreadboardPin;
  readonly nodeState: BreadboardNodeState;
  /** Rendered inline under an expanded pin; empty while collapsed. */
  readonly symbols: readonly BreadboardSymbol[];
  /** Owner symbol ids inside `symbols` whose direct members are currently expanded. */
  readonly expandedSymbolIds: ReadonlySet<string>;
  readonly hiddenSymbolCount: number;
}

export interface SectionView {
  readonly id: string;
  readonly label: string;
  readonly fileCount: number;
  readonly folded: boolean;
  readonly pins: readonly PinView[];
  /** Changed files in this section, whether folded or visible. */
  readonly diffSummary: DiffSummary;
}

export interface RailView {
  readonly id: string;
  readonly label: string;
  readonly fileCount: number;
  readonly symbolCount: number;
  readonly orphanCount: number;
  /** Number of file columns requested for this rail. */
  readonly columns: number;
  readonly hidden: boolean;
  readonly sections: readonly SectionView[];
  /** Changed files in this rail, whether hidden or visible. */
  readonly diffSummary: DiffSummary;
}

/** One visible rail or one run of consecutive hidden rails in the strip. */
export type RailStripItem =
  | { readonly kind: 'rail'; readonly rail: RailView }
  | { readonly kind: 'hidden'; readonly rails: readonly RailView[] };

export function nodeStateOf(state: BreadboardGraphUiState, pinId: string): BreadboardNodeState {
  return state.nodeStates[pinId] === 'expanded' ? 'expanded' : 'collapsed';
}

export function symbolStateOf(
  state: BreadboardGraphUiState,
  symbolId: string,
): BreadboardNodeState {
  return state.symbolStates?.[symbolId] === 'expanded' ? 'expanded' : 'collapsed';
}

/**
 * Resolve one interaction to the node's next state.
 *
 * Expand is the only open mode: a toggle opens a collapsed pin and closes an
 * expanded one.
 */
export function nextNodeState(current: BreadboardNodeState, action: NodeAction): BreadboardNodeState {
  switch (action) {
    case 'expand':
      return 'expanded';
    case 'collapse':
      return 'collapsed';
    case 'toggle':
      return current === 'collapsed' ? 'expanded' : 'collapsed';
  }
}

/** Return a new state with one pin's state applied, or the same object when unchanged. */
export function withNodeState(
  state: BreadboardGraphUiState,
  pinId: string,
  next: BreadboardNodeState,
): BreadboardGraphUiState {
  if (nodeStateOf(state, pinId) === next) return state;

  const nodeStates = { ...state.nodeStates };
  if (next === 'collapsed') delete nodeStates[pinId];
  else nodeStates[pinId] = next;
  return { ...state, nodeStates };
}

/** Return a new state with one owner symbol's state applied, or the same object when unchanged. */
export function withSymbolState(
  state: BreadboardGraphUiState,
  symbolId: string,
  next: BreadboardNodeState,
): BreadboardGraphUiState {
  if (symbolStateOf(state, symbolId) === next) return state;

  const symbolStates = { ...(state.symbolStates ?? {}) };
  if (next === 'collapsed') delete symbolStates[symbolId];
  else symbolStates[symbolId] = next;
  return { ...state, symbolStates };
}

/** Clear every expanded file and owner symbol; ordering is untouched. */
export function collapseAllNodes(state: BreadboardGraphUiState): BreadboardGraphUiState {
  if (
    Object.keys(state.nodeStates).length === 0 &&
    Object.keys(state.symbolStates ?? {}).length === 0
  ) {
    return state;
  }
  return { ...state, nodeStates: {}, symbolStates: {} };
}

export function clampRailColumns(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(MAX_RAIL_COLUMNS, Math.max(1, Math.round(value)));
}

/** Requested file-column count for one rail; unset rails use one column. */
export function railColumnsFor(state: BreadboardGraphUiState, railId: string): number {
  return clampRailColumns(state.railColumns?.[railId] ?? 1);
}

export function railWidth(columns: number): number {
  const count = clampRailColumns(columns);
  return count * RAIL_COLUMN_WIDTH + (count - 1) * RAIL_COLUMN_GAP;
}

/** Columns actually used by a section: never more than it has files. */
export function sectionColumnCount(railColumns: number, pinCount: number): number {
  if (pinCount <= 0) return 0;
  return Math.min(clampRailColumns(railColumns), pinCount);
}

/**
 * Split the ordered pins into column-major slices.
 *
 * Seven pins in two columns become four rows: the first column gets four pins,
 * the second gets three and one empty tail slot.
 */
export function splitPinsIntoColumns<T>(pins: readonly T[], columns: number): readonly (readonly T[])[] {
  const count = sectionColumnCount(columns, pins.length);
  if (count === 0) return [];
  const rows = Math.ceil(pins.length / count);
  return Array.from({ length: count }, (_, index) =>
    pins.slice(index * rows, (index + 1) * rows),
  );
}

export function isRailHidden(state: BreadboardGraphUiState, railId: string): boolean {
  return state.hiddenRails?.includes(railId) ?? false;
}

export function isSectionFoldable(sectionId: string): boolean {
  return sectionId !== '(root)';
}

export function isSectionFolded(
  state: BreadboardGraphUiState,
  railId: string,
  sectionId: string,
): boolean {
  if (!isSectionFoldable(sectionId)) return false;
  return state.foldedSections?.[railId]?.includes(sectionId) ?? false;
}

/** Set one rail's file-column count; one column is the implicit default. */
export function setRailColumns(
  state: BreadboardGraphUiState,
  railId: string,
  columns: number,
): BreadboardGraphUiState {
  const next = clampRailColumns(columns);
  const current = railColumnsFor(state, railId);
  if (current === next) return state;

  const railColumns = { ...(state.railColumns ?? {}) };
  if (next <= 1) delete railColumns[railId];
  else railColumns[railId] = next;
  return { ...state, railColumns };
}

/** Hide or restore one rail. Hidden rails keep their order slot. */
export function setRailHidden(
  state: BreadboardGraphUiState,
  railId: string,
  hidden: boolean,
): BreadboardGraphUiState {
  const present = state.hiddenRails?.includes(railId) ?? false;
  if (present === hidden) return state;
  return {
    ...state,
    hiddenRails: hidden
      ? [...(state.hiddenRails ?? []), railId]
      : (state.hiddenRails ?? []).filter((id) => id !== railId),
  };
}

/** Fold or unfold one subfolder section. */
export function setSectionFolded(
  state: BreadboardGraphUiState,
  railId: string,
  sectionId: string,
  folded: boolean,
): BreadboardGraphUiState {
  if (!isSectionFoldable(sectionId)) return state;
  const current = state.foldedSections?.[railId] ?? [];
  const present = current.includes(sectionId);
  if (present === folded) return state;

  const sections = folded
    ? [...current, sectionId]
    : current.filter((id) => id !== sectionId);
  const foldedSections = { ...(state.foldedSections ?? {}) };
  if (sections.length === 0) delete foldedSections[railId];
  else foldedSections[railId] = sections;
  return { ...state, foldedSections };
}

export type RailFoldAction = 'expand' | 'collapse';

export interface RailFoldSummary {
  /** Foldable subfolder sections in view order; the root section is never included. */
  readonly sectionIds: readonly string[];
  /** How many of those sections are currently folded. */
  readonly foldedCount: number;
  /** Next action for the rail-level toggle, or null when the rail has no subfolders. */
  readonly action: RailFoldAction | null;
}

/**
 * Rail-level Expand/Collapse target set: every subfolder section in one rail.
 *
 * A rail with only root-level files has nothing to fold, so its toggle is
 * absent rather than disabled. Mixed fold sets collapse the rest; only a fully
 * folded rail offers Expand.
 */
export function railFoldSummary(rail: RailView): RailFoldSummary {
  const sectionIds: string[] = [];
  let foldedCount = 0;
  for (const section of rail.sections) {
    if (!isSectionFoldable(section.id)) continue;
    sectionIds.push(section.id);
    if (section.folded) foldedCount += 1;
  }
  const action: RailFoldAction | null =
    sectionIds.length === 0
      ? null
      : foldedCount === sectionIds.length
        ? 'expand'
        : 'collapse';
  return { sectionIds, foldedCount, action };
}

/**
 * Fold or unfold many sections of one rail in a single state change.
 *
 * Folding only adds ids, so a mixed fold set becomes fully folded without
 * dropping an existing entry; unfolding removes only the listed ids. Every
 * other rail and field is untouched, and an unchanged result returns the same
 * state reference so the canvas does not persist a redundant save.
 */
export function setRailSectionsFolded(
  state: BreadboardGraphUiState,
  railId: string,
  sectionIds: readonly string[],
  folded: boolean,
): BreadboardGraphUiState {
  const current = state.foldedSections?.[railId] ?? [];
  const targets = new Set(sectionIds.filter((id) => isSectionFoldable(id)));

  let next: readonly string[];
  if (folded) {
    const present = new Set(current);
    const additions: string[] = [];
    for (const id of targets) {
      if (present.has(id)) continue;
      present.add(id);
      additions.push(id);
    }
    next = additions.length === 0 ? current : [...current, ...additions];
  } else {
    next = current.filter((id) => !targets.has(id));
  }

  if (
    next === current ||
    (next.length === current.length && next.every((id, index) => id === current[index]))
  ) {
    return state;
  }

  const foldedSections = { ...(state.foldedSections ?? {}) };
  if (next.length === 0) delete foldedSections[railId];
  else foldedSections[railId] = next;
  return { ...state, foldedSections };
}

export function hiddenRailAnchorId(railId: string): string {
  return `${HIDDEN_RAIL_ANCHOR_PREFIX}${railId}`;
}

export function hiddenSectionAnchorId(railId: string, sectionId: string): string {
  return `${HIDDEN_SECTION_ANCHOR_PREFIX}${JSON.stringify([railId, sectionId])}`;
}

export function isHiddenAnchorId(anchorId: string): boolean {
  return (
    anchorId.startsWith(HIDDEN_RAIL_ANCHOR_PREFIX) ||
    anchorId.startsWith(HIDDEN_SECTION_ANCHOR_PREFIX)
  );
}

export function symbolAnchorId(symbolId: string): string {
  return `${SYMBOL_ANCHOR_PREFIX}${symbolId}`;
}

export function isSymbolAnchorId(anchorId: string): boolean {
  return anchorId.startsWith(SYMBOL_ANCHOR_PREFIX);
}

/** Symbol ids that currently have a row in the DOM (subject to the symbol cap). */
export function renderedSymbolIds(rails: readonly RailView[]): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const rail of rails) {
    for (const section of rail.sections) {
      for (const pin of section.pins) {
        for (const symbol of pin.symbols) ids.add(symbol.id);
      }
    }
  }
  return ids;
}

/**
 * Anchor key for one pin: its own id while visible, otherwise the `+` element
 * that stands in for its hidden rail or folded section.
 */
export function pinAnchorId(state: BreadboardGraphUiState, pin: BreadboardPin): string {
  if (isRailHidden(state, pin.railId)) return hiddenRailAnchorId(pin.railId);
  if (isSectionFolded(state, pin.railId, pin.sectionId)) {
    return hiddenSectionAnchorId(pin.railId, pin.sectionId);
  }
  return pin.id;
}

export function isPinVisible(state: BreadboardGraphUiState, pin: BreadboardPin): boolean {
  return pinAnchorId(state, pin) === pin.id;
}

/** Group ordered rails into visible rails and runs of consecutive hidden rails. */
export function groupRailRuns(rails: readonly RailView[]): readonly RailStripItem[] {
  const items: RailStripItem[] = [];
  let hidden: RailView[] = [];
  const flush = () => {
    if (hidden.length > 0) {
      items.push({ kind: 'hidden', rails: hidden });
      hidden = [];
    }
  };
  for (const rail of rails) {
    if (rail.hidden) {
      hidden.push(rail);
      continue;
    }
    flush();
    items.push({ kind: 'rail', rail });
  }
  flush();
  return items;
}

function rankMap(order: readonly string[]): Map<string, number> {
  const ranks = new Map<string, number>();
  for (let index = 0; index < order.length; index += 1) {
    const id = order[index]!;
    if (!ranks.has(id)) ranks.set(id, index);
  }
  return ranks;
}

function compareRank(a: string, b: string, ranks: ReadonlyMap<string, number>): number {
  const ra = ranks.get(a);
  const rb = ranks.get(b);
  if (ra === undefined && rb === undefined) return 0;
  if (ra === undefined) return 1;
  if (rb === undefined) return -1;
  return ra - rb;
}

/**
 * Pins in user order inside one section, then pins without an override in the
 * projection's stable order. Sorting is stable, so untouched pins keep their
 * relative positions when a new pin appears.
 */
export function orderedPins(
  pins: readonly BreadboardPin[],
  savedOrder: readonly string[] | undefined,
): readonly BreadboardPin[] {
  if (!savedOrder || savedOrder.length === 0) return pins;
  const ranks = rankMap(savedOrder);
  return [...pins].sort((a, b) => compareRank(a.id, b.id, ranks));
}

/** Rails in user order; unknown saved ids are ignored and new rails follow. */
export function orderedRails(
  graph: ProjectedGraph,
  state: BreadboardGraphUiState,
): readonly BreadboardRail[] {
  if (state.railOrder.length === 0) return graph.rails;
  const ranks = rankMap(state.railOrder);
  return [...graph.rails].sort((a, b) => compareRank(a.id, b.id, ranks));
}

function capSymbols(
  symbols: readonly BreadboardSymbol[],
  ensureSymbolId?: string | null,
): {
  readonly symbols: readonly BreadboardSymbol[];
  readonly hidden: number;
} {
  if (symbols.length <= MAX_VISIBLE_SYMBOLS) return { symbols, hidden: 0 };
  const slice = symbols.slice(0, MAX_VISIBLE_SYMBOLS);
  if (ensureSymbolId && !slice.some((symbol) => symbol.id === ensureSymbolId)) {
    const target = symbols.find((symbol) => symbol.id === ensureSymbolId);
    if (target) {
      return {
        symbols: [...slice, target],
        hidden: symbols.length - (slice.length + 1),
      };
    }
  }
  return {
    symbols: slice,
    hidden: symbols.length - MAX_VISIBLE_SYMBOLS,
  };
}

function visiblePinSymbols(
  symbols: readonly BreadboardSymbol[],
  state: BreadboardGraphUiState,
): readonly BreadboardSymbol[] {
  let hasCollapsedMember = false;
  for (const symbol of symbols) {
    if (symbol.parentId && symbolStateOf(state, symbol.parentId) !== 'expanded') {
      hasCollapsedMember = true;
      break;
    }
  }
  if (!hasCollapsedMember) return symbols;
  return symbols.filter(
    (symbol) => !symbol.parentId || symbolStateOf(state, symbol.parentId) === 'expanded',
  );
}

function expandedOwnersIn(
  symbols: readonly BreadboardSymbol[],
  state: BreadboardGraphUiState,
): ReadonlySet<string> {
  let expanded: Set<string> | null = null;
  for (const symbol of symbols) {
    if ((symbol.memberCount ?? 0) > 0 && symbolStateOf(state, symbol.id) === 'expanded') {
      if (!expanded) expanded = new Set<string>();
      expanded.add(symbol.id);
    }
  }
  return expanded ?? EMPTY_EXPANDED_SYMBOLS;
}

export interface BuildRailViewsOptions {
  /** Keep this symbol visible even if its file exceeds `MAX_VISIBLE_SYMBOLS`. */
  readonly ensureSymbolId?: string | null;
}

/**
 * Flatten the canonical graph into the rails the canvas paints.
 *
 * An expanded pin keeps its row and carries a capped slice of its visible
 * symbols inline (with members hidden until their owner symbol is expanded);
 * a state stored for a pin without symbols (or for a pin that no longer exists)
 * is ignored.
 */
export function buildRailViews(
  graph: ProjectedGraph,
  state: BreadboardGraphUiState,
  options?: BuildRailViewsOptions,
): readonly RailView[] {
  const ensureSymbolId = options?.ensureSymbolId ?? null;
  return orderedRails(graph, state).map((rail) => {
    const savedPinOrder = state.pinOrder[rail.id];
    const columns = railColumnsFor(state, rail.id);
    const hidden = isRailHidden(state, rail.id);
    const railDiffSummary = summarizeDiffPins(
      rail.sections.flatMap((section) => section.pins),
    );

    const sections: SectionView[] = rail.sections.map((section) => {
      const folded = isSectionFolded(state, rail.id, section.id);
      const pins = hidden || folded
        ? []
        : orderedPins(section.pins, savedPinOrder).map((pin): PinView => {
            const nodeState = pin.symbols.length > 0 ? nodeStateOf(state, pin.id) : 'collapsed';

            if (nodeState === 'expanded') {
              const visible = capSymbols(visiblePinSymbols(pin.symbols, state), ensureSymbolId);
              return {
                pin,
                nodeState,
                symbols: visible.symbols,
                expandedSymbolIds: expandedOwnersIn(visible.symbols, state),
                hiddenSymbolCount: visible.hidden,
              };
            }

            return {
              pin,
              nodeState: 'collapsed',
              symbols: EMPTY_SYMBOLS,
              expandedSymbolIds: EMPTY_EXPANDED_SYMBOLS,
              hiddenSymbolCount: 0,
            };
          });

      return {
        id: section.id,
        label: section.label,
        fileCount: section.pins.length,
        folded,
        pins,
        diffSummary: summarizeDiffPins(section.pins),
      };
    });

    return {
      id: rail.id,
      label: rail.label,
      fileCount: rail.fileCount,
      symbolCount: rail.symbolCount,
      orphanCount: rail.orphanCount,
      columns,
      hidden,
      sections,
      diffSummary: railDiffSummary,
    };
  });
}

/** Number of visible (existing) expanded nodes, for the Collapse All state. */
export function expandedNodeCount(rails: readonly RailView[]): number {
  let count = 0;
  for (const rail of rails) {
    for (const section of rail.sections) {
      for (const pin of section.pins) {
        if (pin.nodeState === 'expanded') count += 1;
      }
    }
  }
  return count;
}

export type DropPosition = 'before' | 'after';

/**
 * Move one id next to another, preserving every other id's relative order.
 * Returns the same array when the move is a no-op or an endpoint is missing.
 */
export function moveWithinList(
  ids: readonly string[],
  fromId: string,
  toId: string,
  position: DropPosition,
): readonly string[] {
  const from = ids.indexOf(fromId);
  if (from < 0 || fromId === toId) return ids;

  const next = [...ids];
  next.splice(from, 1);
  const target = next.indexOf(toId);
  if (target < 0) return ids;

  next.splice(position === 'after' ? target + 1 : target, 0, fromId);
  return next;
}

/** Persist a rail drop by storing the complete visible rail order. */
export function reorderRails(
  graph: ProjectedGraph,
  state: BreadboardGraphUiState,
  fromId: string,
  toId: string,
  position: DropPosition,
): BreadboardGraphUiState {
  const current = orderedRails(graph, state).map((rail) => rail.id);
  const next = moveWithinList(current, fromId, toId, position);
  if (next === current) return state;
  return { ...state, railOrder: next };
}

/**
 * Persist a pin drop inside its own section.
 *
 * Section membership is path-derived, so moving a pin across sections or rails
 * is rejected rather than silently changing its group.
 */
export function reorderPins(
  graph: ProjectedGraph,
  state: BreadboardGraphUiState,
  railId: string,
  sectionId: string,
  fromId: string,
  toId: string,
  position: DropPosition,
): BreadboardGraphUiState {
  const rail = graph.rails.find((entry) => entry.id === railId);
  const section = rail?.sections.find((entry) => entry.id === sectionId);
  if (!rail || !section) return state;
  if (!section.pins.some((pin) => pin.id === fromId) || !section.pins.some((pin) => pin.id === toId)) {
    return state;
  }

  const savedOrder = state.pinOrder[rail.id];
  const current: string[] = [];
  for (const entry of rail.sections) {
    for (const pin of orderedPins(entry.pins, savedOrder)) current.push(pin.id);
  }

  const next = moveWithinList(current, fromId, toId, position);
  if (next === current) return state;
  return { ...state, pinOrder: { ...state.pinOrder, [rail.id]: next } };
}
