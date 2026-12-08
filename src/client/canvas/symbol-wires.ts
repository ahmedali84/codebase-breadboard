import type {
  BreadboardGraphUiState,
  BreadboardPin,
  BreadboardSymbol,
  BreadboardSymbolEdge,
} from '../../shared/types.js';
import { isPinVisible, pinAnchorId, symbolAnchorId } from './layout.js';
import type { CanvasWire, WireDirection } from './model.js';

export const MAX_SYMBOL_WIRES = 300;

export interface SymbolWireSelection {
  readonly wires: readonly CanvasWire[];
  readonly hiddenCount: number;
  /** File pins containing selected symbols or any direct symbol edge endpoint. */
  readonly connectedPinIds: ReadonlySet<string>;
  /** Visible symbol rows that are selected or serve as wire endpoints. */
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
  const selectedScopeByRawId = new Map<string, string>();
  for (const id of selection) {
    const entry = symbolPins.get(id);
    if (!entry) continue;
    selectedScopeByRawId.set(id, id);
    connectedPinIds.add(entry.pin.id);
    connectedSymbolIds.add(id);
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
    if (fromInfo.visibleSymbolId) connectedSymbolIds.add(fromInfo.visibleSymbolId);
    if (toInfo.visibleSymbolId) connectedSymbolIds.add(toInfo.visibleSymbolId);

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
