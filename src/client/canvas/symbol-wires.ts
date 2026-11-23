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
  /** Visible symbol rows that are direct symbol edge endpoints. */
  readonly connectedSymbolIds: ReadonlySet<string>;
}

interface SymbolPin {
  readonly pin: BreadboardPin;
  readonly symbol: BreadboardSymbol;
}

function buildSymbolPins(pinsById: ReadonlyMap<string, BreadboardPin>): ReadonlyMap<string, SymbolPin> {
  const symbols = new Map<string, SymbolPin>();
  for (const pin of pinsById.values()) {
    for (const symbol of pin.symbols) symbols.set(symbol.id, { pin, symbol });
  }
  return symbols;
}

/**
 * Symbol-level wires for the selected symbol(s).
 *
 * A remote symbol with a rendered row is a symbol-to-symbol endpoint. A remote
 * symbol whose row is collapsed, capped, folded, or hidden aggregates to its
 * file pin (or that pin's hidden `+` anchor), so no endpoint disappears.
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
  for (const id of selection) {
    const entry = symbolPins.get(id);
    if (!entry) continue;
    connectedPinIds.add(entry.pin.id);
    connectedSymbolIds.add(id);
  }
  const resolve = (symbolId: string): { anchor: string; pin: BreadboardPin } | null => {
    const entry = symbolPins.get(symbolId);
    if (!entry) return null;
    const visible = visibleSymbolIds.has(symbolId) && isPinVisible(state, entry.pin);
    return {
      anchor: visible ? symbolAnchorId(symbolId) : pinAnchorId(state, entry.pin),
      pin: entry.pin,
    };
  };

  const groups = new Map<
    string,
    { from: string; to: string; direction: WireDirection; count: number; inferred: boolean }
  >();
  let hiddenCount = 0;

  for (const edge of edges) {
    const sourceSelected = selected.has(edge.source);
    const targetSelected = selected.has(edge.target);
    if (!sourceSelected && !targetSelected) continue;

    const fromInfo = resolve(edge.source);
    const toInfo = resolve(edge.target);
    if (!fromInfo || !toInfo) continue;

    connectedPinIds.add(fromInfo.pin.id);
    connectedPinIds.add(toInfo.pin.id);
    if (visibleSymbolIds.has(edge.source) && isPinVisible(state, fromInfo.pin)) {
      connectedSymbolIds.add(edge.source);
    }
    if (visibleSymbolIds.has(edge.target) && isPinVisible(state, toInfo.pin)) {
      connectedSymbolIds.add(edge.target);
    }

    if (fromInfo.anchor === toInfo.anchor) continue;

    const direction: WireDirection =
      activeId !== null && edge.source === activeId
        ? 'out'
        : activeId !== null && edge.target === activeId
          ? 'in'
          : sourceSelected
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
