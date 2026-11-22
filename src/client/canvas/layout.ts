import type {
  BreadboardGraphUiState,
  BreadboardNodeState,
  BreadboardPin,
  BreadboardRail,
  BreadboardSymbol,
  ProjectedGraph,
} from '../../shared/types.js';

/**
 * Presentation model for the breadboard canvas.
 *
 * The projection stays canonical and deterministic; this module layers the
 * user's node states and (later) manual order over it. It is DOM-free so the
 * expand, ordering and drag-reducer rules are unit tested with `bun test`.
 */

/** Maximum symbol rows rendered under an expanded pin. */
export const MAX_VISIBLE_SYMBOLS = 200;

const EMPTY_SYMBOLS: readonly BreadboardSymbol[] = [];

export type NodeAction = 'expand' | 'collapse' | 'toggle';

export interface PinView {
  readonly pin: BreadboardPin;
  readonly nodeState: BreadboardNodeState;
  /** Rendered inline under an expanded pin; empty while collapsed. */
  readonly symbols: readonly BreadboardSymbol[];
  readonly hiddenSymbolCount: number;
}

export interface SectionView {
  readonly id: string;
  readonly label: string;
  readonly pins: readonly PinView[];
}

export interface RailView {
  readonly id: string;
  readonly label: string;
  readonly fileCount: number;
  readonly symbolCount: number;
  readonly orphanCount: number;
  readonly sections: readonly SectionView[];
}

export function nodeStateOf(state: BreadboardGraphUiState, pinId: string): BreadboardNodeState {
  return state.nodeStates[pinId] === 'expanded' ? 'expanded' : 'collapsed';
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

/** Clear every expanded node; ordering is untouched. */
export function collapseAllNodes(state: BreadboardGraphUiState): BreadboardGraphUiState {
  if (Object.keys(state.nodeStates).length === 0) return state;
  return { ...state, nodeStates: {} };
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

function capSymbols(symbols: readonly BreadboardSymbol[]): {
  readonly symbols: readonly BreadboardSymbol[];
  readonly hidden: number;
} {
  if (symbols.length <= MAX_VISIBLE_SYMBOLS) return { symbols, hidden: 0 };
  return {
    symbols: symbols.slice(0, MAX_VISIBLE_SYMBOLS),
    hidden: symbols.length - MAX_VISIBLE_SYMBOLS,
  };
}

/**
 * Flatten the canonical graph into the rails the canvas paints.
 *
 * An expanded pin keeps its row and carries a capped slice of its symbols inline;
 * a state stored for a pin without symbols (or for a pin that no longer exists)
 * is ignored.
 */
export function buildRailViews(
  graph: ProjectedGraph,
  state: BreadboardGraphUiState,
): readonly RailView[] {
  return orderedRails(graph, state).map((rail) => {
    const savedPinOrder = state.pinOrder[rail.id];

    const sections: SectionView[] = rail.sections.map((section) => ({
      id: section.id,
      label: section.label,
      pins: orderedPins(section.pins, savedPinOrder).map((pin): PinView => {
        const nodeState = pin.symbols.length > 0 ? nodeStateOf(state, pin.id) : 'collapsed';

        if (nodeState === 'expanded') {
          const visible = capSymbols(pin.symbols);
          return { pin, nodeState, symbols: visible.symbols, hiddenSymbolCount: visible.hidden };
        }

        return { pin, nodeState: 'collapsed', symbols: EMPTY_SYMBOLS, hiddenSymbolCount: 0 };
      }),
    }));

    return {
      id: rail.id,
      label: rail.label,
      fileCount: rail.fileCount,
      symbolCount: rail.symbolCount,
      orphanCount: rail.orphanCount,
      sections,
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
