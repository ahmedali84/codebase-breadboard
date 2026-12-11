import type {
  BreadboardEdge,
  BreadboardGraphUiState,
  BreadboardPin,
  BreadboardSymbol,
  BreadboardSymbolEdge,
} from '@breadboard/core/shared';
import {
  isPinVisible,
  nodeStateOf,
  pinAnchorId,
  setRailHidden,
  setSectionFolded,
  symbolAnchorId,
  symbolStateOf,
  withNodeState,
  withSymbolState,
} from './layout.js';
import type { CanvasWire, WireDirection } from './model.js';

export const MAX_SYMBOL_WIRES = 300;

export interface SymbolWireSelection {
  readonly wires: readonly CanvasWire[];
  readonly hiddenCount: number;
  /** File pins containing selected symbols or any direct symbol edge endpoint. */
  readonly connectedPinIds: ReadonlySet<string>;
  /** Visible symbol rows that are selected, serve as wire endpoints, or are ancestors of one. */
  readonly connectedSymbolIds: ReadonlySet<string>;
}

interface SymbolPin {
  readonly pin: BreadboardPin;
  readonly symbol: BreadboardSymbol;
}

interface ResolvedEndpoint {
  readonly anchor: string;
  readonly pin: BreadboardPin;
  readonly visibleSymbolId: string | null;
}

function buildSymbolPins(pinsById: ReadonlyMap<string, BreadboardPin>): ReadonlyMap<string, SymbolPin> {
  const symbols = new Map<string, SymbolPin>();
  for (const pin of pinsById.values()) {
    for (const symbol of pin.symbols) symbols.set(symbol.id, { pin, symbol });
  }
  return symbols;
}

/**
 * Direct child symbol ids for a file pin: top-level symbols only.
 *
 * Members owned by a container symbol (e.g. class methods) are excluded so the
 * selection stays at one level and respects ancestor/descendant exclusion.
 */
export function directPinChildSymbolIds(pin: BreadboardPin): readonly string[] {
  const ids: string[] = [];
  for (const symbol of pin.symbols) {
    if (!symbol.parentId) ids.push(symbol.id);
  }
  return ids;
}

/** Direct child symbol ids for an owner symbol (e.g. methods of a class). */
export function directOwnerChildSymbolIds(
  pin: BreadboardPin,
  ownerSymbolId: string,
): readonly string[] {
  const ids: string[] = [];
  for (const symbol of pin.symbols) {
    if (symbol.parentId === ownerSymbolId) ids.push(symbol.id);
  }
  return ids;
}

/**
 * Update symbol selection with ancestor/descendant exclusion.
 *
 * A container symbol (e.g. a class) and its own members (methods) cannot be
 * selected simultaneously: adding a member drops its owning container and adding
 * a container drops its members, while disjoint symbols across levels (e.g. a
 * method and a top-level function in another file) can still be multi-selected.
 */
export function toggleSymbolSelection(
  current: readonly string[],
  clickedId: string,
  additive: boolean,
  parentOf: (symbolId: string) => string | undefined,
): readonly string[] {
  if (!additive) return [clickedId];
  if (current.includes(clickedId)) {
    return current.filter((id) => id !== clickedId);
  }
  const clickedParent = parentOf(clickedId);
  const filtered = current.filter(
    (id) => id !== clickedParent && parentOf(id) !== clickedId,
  );
  return [...filtered, clickedId];
}

/**
 * Symbol-level wires for the selected symbol(s).
 *
 * Selecting an owner symbol (e.g. a class) aggregates external edges across the
 * owner and all of its direct members onto the owner's row, dropping intra-owner
 * calls whether the owner is collapsed or expanded. On the remote side, a visible
 * symbol row lands symbol-to-symbol; a hidden member aggregates onto its visible
 * parent class row; a collapsed file, capped row, folded section, or hidden rail
 * aggregates onto its file pin or hidden `+` anchor.
 */
export function buildSymbolWireSelection(
  edges: readonly BreadboardSymbolEdge[],
  selection: readonly string[],
  activeId: string | null,
  pinsById: ReadonlyMap<string, BreadboardPin>,
  visibleSymbolIds: ReadonlySet<string>,
  state: BreadboardGraphUiState,
  maxWires = MAX_SYMBOL_WIRES,
): SymbolWireSelection {
  const selected = new Set(selection);
  const connectedPinIds = new Set<string>();
  const connectedSymbolIds = new Set<string>();
  if (selected.size === 0) {
    return { wires: [], hiddenCount: 0, connectedPinIds, connectedSymbolIds };
  }

  const symbolPins = buildSymbolPins(pinsById);
  const addVisibleAncestors = (symbolId: string) => {
    let parentId = symbolPins.get(symbolId)?.symbol.parentId;
    const seen = new Set<string>([symbolId]);
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
      if (visibleSymbolIds.has(parentId)) {
        connectedSymbolIds.add(parentId);
      }
      parentId = symbolPins.get(parentId)?.symbol.parentId;
    }
  };
  const selectedScopeByRawId = new Map<string, string>();
  for (const id of selection) {
    const entry = symbolPins.get(id);
    if (!entry) continue;
    selectedScopeByRawId.set(id, id);
    connectedPinIds.add(entry.pin.id);
    connectedSymbolIds.add(id);
    addVisibleAncestors(id);
  }
  for (const [rawId, { symbol }] of symbolPins.entries()) {
    if (symbol.parentId && selected.has(symbol.parentId) && !selected.has(rawId)) {
      selectedScopeByRawId.set(rawId, symbol.parentId);
    }
  }

  const resolve = (rawSymbolId: string, scopeId: string | null): ResolvedEndpoint | null => {
    const entry = symbolPins.get(rawSymbolId);
    if (!entry) return null;

    if (scopeId !== null) {
      const scopeEntry = symbolPins.get(scopeId);
      if (!scopeEntry) return null;
      const scopeVisible =
        visibleSymbolIds.has(scopeId) && isPinVisible(state, scopeEntry.pin);
      return {
        anchor: scopeVisible ? symbolAnchorId(scopeId) : pinAnchorId(state, scopeEntry.pin),
        pin: scopeEntry.pin,
        visibleSymbolId: scopeVisible ? scopeId : null,
      };
    }

    if (!isPinVisible(state, entry.pin)) {
      return {
        anchor: pinAnchorId(state, entry.pin),
        pin: entry.pin,
        visibleSymbolId: null,
      };
    }

    if (visibleSymbolIds.has(rawSymbolId)) {
      return {
        anchor: symbolAnchorId(rawSymbolId),
        pin: entry.pin,
        visibleSymbolId: rawSymbolId,
      };
    }

    if (entry.symbol.parentId && visibleSymbolIds.has(entry.symbol.parentId)) {
      return {
        anchor: symbolAnchorId(entry.symbol.parentId),
        pin: entry.pin,
        visibleSymbolId: entry.symbol.parentId,
      };
    }

    return {
      anchor: pinAnchorId(state, entry.pin),
      pin: entry.pin,
      visibleSymbolId: null,
    };
  };

  const groups = new Map<
    string,
    { from: string; to: string; direction: WireDirection; count: number; inferred: boolean }
  >();
  let hiddenCount = 0;

  for (const edge of edges) {
    const sourceScope = selectedScopeByRawId.get(edge.source) ?? null;
    const targetScope = selectedScopeByRawId.get(edge.target) ?? null;
    if (sourceScope === null && targetScope === null) continue;
    if (sourceScope !== null && sourceScope === targetScope) continue;

    const fromInfo = resolve(edge.source, sourceScope);
    const toInfo = resolve(edge.target, targetScope);
    if (!fromInfo || !toInfo) continue;

    connectedPinIds.add(fromInfo.pin.id);
    connectedPinIds.add(toInfo.pin.id);
    if (fromInfo.visibleSymbolId) {
      connectedSymbolIds.add(fromInfo.visibleSymbolId);
      addVisibleAncestors(fromInfo.visibleSymbolId);
    }
    if (toInfo.visibleSymbolId) {
      connectedSymbolIds.add(toInfo.visibleSymbolId);
      addVisibleAncestors(toInfo.visibleSymbolId);
    }

    if (fromInfo.anchor === toInfo.anchor) continue;

    const direction: WireDirection =
      activeId !== null && sourceScope === activeId
        ? 'out'
        : activeId !== null && targetScope === activeId
          ? 'in'
          : sourceScope !== null
            ? 'out'
            : 'in';
    const inferred = edge.confidence === 'INFERRED';
    const key = `${fromInfo.anchor}\u0000${toInfo.anchor}\u0000${direction}\u0000${inferred ? '1' : '0'}`;
    const existing = groups.get(key);
    if (existing) {
      existing.count += 1;
      continue;
    }
    if (groups.size >= maxWires) {
      hiddenCount += 1;
      continue;
    }
    groups.set(key, {
      from: fromInfo.anchor,
      to: toInfo.anchor,
      direction,
      count: 1,
      inferred,
    });
  }

  return {
    wires: [...groups.entries()].map(([key, group]) => ({
      id: key,
      from: group.from,
      to: group.to,
      direction: group.direction,
      count: group.count,
      inferred: group.inferred,
    })),
    hiddenCount,
    connectedPinIds,
    connectedSymbolIds,
  };
}

export type ConnectedToggleAction = 'expand' | 'collapse';

export interface ConnectedSymbolTargetPin {
  readonly id: string;
  readonly railId: string;
  readonly sectionId: string;
  /** False for symbol-less files whose hidden rail/section can still be revealed. */
  readonly expandable: boolean;
}

export interface ConnectedSymbolsSummary {
  /** Remote file pins (excluding the active symbol's own file) connected to the active symbol. */
  readonly pins: readonly ConnectedSymbolTargetPin[];
  /** Connected owner symbols (excluding the active symbol and its own owner) whose members are endpoints. */
  readonly ownerSymbolIds: readonly string[];
  /** Next toggle action, or null when there are no connected targets to expand or collapse. */
  readonly action: ConnectedToggleAction | null;
}

/**
 * Connected reveal/collapse target set for one active symbol.
 *
 * Traces edges incident to the active symbol (including direct members when the
 * active symbol is an owner class, dropping intra-owner edges) and collects the
 * remote file pins and connected owner symbols needed to expose every endpoint
 * at its lowest level. The active symbol's own file and own parent class are
 * excluded so collapsing never hides the active selection.
 *
 * Returns `collapse` only when every connected remote pin is visible and
 * expanded and every connected owner symbol is expanded; mixed or collapsed
 * states return `expand`, and symbols with no targets return `null`.
 */
export function connectedSymbolsSummary(
  edges: readonly BreadboardSymbolEdge[],
  activeSymbolId: string | null,
  pinsById: ReadonlyMap<string, BreadboardPin>,
  state: BreadboardGraphUiState,
): ConnectedSymbolsSummary {
  if (activeSymbolId === null) {
    return { pins: [], ownerSymbolIds: [], action: null };
  }

  const symbolPins = buildSymbolPins(pinsById);
  const activeEntry = symbolPins.get(activeSymbolId);
  if (!activeEntry) {
    return { pins: [], ownerSymbolIds: [], action: null };
  }

  const scopeIds = new Set<string>([activeSymbolId]);
  for (const [rawId, { symbol }] of symbolPins.entries()) {
    if (symbol.parentId === activeSymbolId) scopeIds.add(rawId);
  }

  const activePinId = activeEntry.pin.id;
  const activeParentId = activeEntry.symbol.parentId;
  const remotePins = new Map<string, BreadboardPin>();
  const ownerSymbolIds = new Set<string>();

  for (const edge of edges) {
    const sourceInScope = scopeIds.has(edge.source);
    const targetInScope = scopeIds.has(edge.target);
    if (sourceInScope === targetInScope) continue;

    const remoteId = sourceInScope ? edge.target : edge.source;
    const remoteEntry = symbolPins.get(remoteId);
    if (!remoteEntry) continue;

    if (remoteEntry.pin.id !== activePinId && remoteEntry.pin.symbols.length > 0) {
      remotePins.set(remoteEntry.pin.id, remoteEntry.pin);
    }

    const remoteParentId = remoteEntry.symbol.parentId;
    if (
      remoteParentId &&
      remoteParentId !== activeSymbolId &&
      remoteParentId !== activeParentId &&
      symbolPins.has(remoteParentId)
    ) {
      ownerSymbolIds.add(remoteParentId);
    }
  }

  const pins: ConnectedSymbolTargetPin[] = [];
  let allExpanded = true;
  for (const pin of remotePins.values()) {
    pins.push({ id: pin.id, railId: pin.railId, sectionId: pin.sectionId, expandable: true });
    if (!isPinVisible(state, pin) || nodeStateOf(state, pin.id) !== 'expanded') {
      allExpanded = false;
    }
  }

  const owners = [...ownerSymbolIds];
  for (const ownerId of owners) {
    if (symbolStateOf(state, ownerId) !== 'expanded') {
      allExpanded = false;
    }
  }

  if (pins.length === 0 && owners.length === 0) {
    return { pins, ownerSymbolIds: owners, action: null };
  }

  return {
    pins,
    ownerSymbolIds: owners,
    action: allExpanded ? 'collapse' : 'expand',
  };
}

/**
 * Connected reveal/collapse target set for one active file pin.
 *
 * Traces file-level edges incident to `activePinId` (excluding self-loops) and
 * collects the remote file pins so hidden rails and folded subfolder sections
 * can be revealed and connected files with symbols can be expanded one level
 * (leaving nested owner classes collapsed).
 *
 * Returns `collapse` only when every connected remote pin is visible and every
 * expandable connected pin is already expanded; mixed or collapsed states
 * return `expand`, and pins with nothing to reveal or expand return `null`.
 */
export function connectedPinSummary(
  edges: readonly BreadboardEdge[],
  activePinId: string | null,
  pinsById: ReadonlyMap<string, BreadboardPin>,
  state: BreadboardGraphUiState,
): ConnectedSymbolsSummary {
  if (activePinId === null || !pinsById.has(activePinId)) {
    return { pins: [], ownerSymbolIds: [], action: null };
  }

  const remotePins = new Map<string, BreadboardPin>();
  for (const edge of edges) {
    let remoteId: string | null = null;
    if (edge.source === activePinId && edge.target !== activePinId) {
      remoteId = edge.target;
    } else if (edge.target === activePinId && edge.source !== activePinId) {
      remoteId = edge.source;
    }
    if (!remoteId) continue;
    const remotePin = pinsById.get(remoteId);
    if (remotePin) remotePins.set(remotePin.id, remotePin);
  }

  const pins: ConnectedSymbolTargetPin[] = [];
  let needsExpand = false;
  let hasExpandable = false;
  for (const pin of remotePins.values()) {
    const expandable = pin.symbols.length > 0;
    pins.push({ id: pin.id, railId: pin.railId, sectionId: pin.sectionId, expandable });
    if (expandable) hasExpandable = true;
    if (!isPinVisible(state, pin) || (expandable && nodeStateOf(state, pin.id) !== 'expanded')) {
      needsExpand = true;
    }
  }

  if (pins.length === 0) {
    return { pins, ownerSymbolIds: [], action: null };
  }
  if (needsExpand) {
    return { pins, ownerSymbolIds: [], action: 'expand' };
  }
  return {
    pins,
    ownerSymbolIds: [],
    action: hasExpandable ? 'collapse' : null,
  };
}

/**
 * Expand or collapse all connected targets of the active node in one atomic
 * persisted state transition.
 *
 * Expanding unhides hidden rails, unfolds folded subfolder sections, expands
 * connected remote file pins (when they have symbols), and expands connected
 * owner symbols. Collapsing closes those connected remote file pins and
 * connected owner symbols without re-hiding rails or re-folding sections.
 */
export function applyConnectedSymbolsAction(
  state: BreadboardGraphUiState,
  summary: ConnectedSymbolsSummary,
  action: ConnectedToggleAction | null = summary.action,
): BreadboardGraphUiState {
  if (action === null) return state;

  let next = state;
  if (action === 'expand') {
    for (const pin of summary.pins) {
      next = setRailHidden(next, pin.railId, false);
      next = setSectionFolded(next, pin.railId, pin.sectionId, false);
      if (pin.expandable) next = withNodeState(next, pin.id, 'expanded');
    }
    for (const ownerId of summary.ownerSymbolIds) {
      next = withSymbolState(next, ownerId, 'expanded');
    }
    return next;
  }

  for (const pin of summary.pins) {
    if (pin.expandable) next = withNodeState(next, pin.id, 'collapsed');
  }
  for (const ownerId of summary.ownerSymbolIds) {
    next = withSymbolState(next, ownerId, 'collapsed');
  }
  return next;
}
