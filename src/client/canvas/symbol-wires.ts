import type {
  BreadboardEdge,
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

export interface BreadboardConnection {
  readonly fileId: string;
  readonly fileName: string;
  readonly filePath: string;
  readonly count: number;
  readonly relations: Readonly<Record<string, number>>;
  readonly outCount: number;
  readonly inCount: number;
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

function compareConnections(a: BreadboardConnection, b: BreadboardConnection): number {
  return b.count - a.count || a.fileName.localeCompare(b.fileName);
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

function addRelation(relations: Record<string, number>, relation: string): void {
  relations[relation] = (relations[relation] ?? 0) + 1;
}

/** Symbol-edge connections grouped by remote file, for the active symbol. */
export function buildSymbolConnections(
  edges: readonly BreadboardSymbolEdge[],
  activeSymbolId: string | null,
  pinsById: ReadonlyMap<string, BreadboardPin>,
): readonly BreadboardConnection[] {
  if (activeSymbolId === null) return [];
  const symbolPins = buildSymbolPins(pinsById);
  const groups = new Map<
    string,
    { pin: BreadboardPin; count: number; relations: Record<string, number>; outCount: number; inCount: number }
  >();

  for (const edge of edges) {
    const outgoing = edge.source === activeSymbolId;
    const incoming = edge.target === activeSymbolId;
    if (!outgoing && !incoming) continue;
    const remoteId = outgoing ? edge.target : edge.source;
    const remote = symbolPins.get(remoteId);
    if (!remote) continue;

    let group = groups.get(remote.pin.id);
    if (!group) {
      group = { pin: remote.pin, count: 0, relations: {}, outCount: 0, inCount: 0 };
      groups.set(remote.pin.id, group);
    }
    group.count += 1;
    addRelation(group.relations, edge.relation);
    if (outgoing) group.outCount += 1;
    if (incoming) group.inCount += 1;
  }

  return [...groups.values()]
    .map((group) => ({
      fileId: group.pin.id,
      fileName: group.pin.fileName,
      filePath: group.pin.filePath,
      count: group.count,
      relations: group.relations,
      outCount: group.outCount,
      inCount: group.inCount,
    }))
    .sort(compareConnections);
}

/** File-edge connections grouped by remote file, for the active file pin. */
export function buildFileConnections(
  edges: readonly BreadboardEdge[],
  activePinId: string | null,
  pinsById: ReadonlyMap<string, BreadboardPin>,
): readonly BreadboardConnection[] {
  if (activePinId === null) return [];
  const groups = new Map<
    string,
    { pin: BreadboardPin; count: number; relations: Record<string, number>; outCount: number; inCount: number }
  >();

  for (const edge of edges) {
    const outgoing = edge.source === activePinId;
    const incoming = edge.target === activePinId;
    if (!outgoing && !incoming) continue;
    const remoteId = outgoing ? edge.target : edge.source;
    const remote = pinsById.get(remoteId);
    if (!remote) continue;

    let group = groups.get(remote.id);
    if (!group) {
      group = { pin: remote, count: 0, relations: {}, outCount: 0, inCount: 0 };
      groups.set(remote.id, group);
    }
    group.count += 1;
    for (const [relation, count] of Object.entries(edge.relations)) {
      group.relations[relation] = (group.relations[relation] ?? 0) + count;
    }
    if (outgoing) group.outCount += 1;
    if (incoming) group.inCount += 1;
  }

  return [...groups.values()]
    .map((group) => ({
      fileId: group.pin.id,
      fileName: group.pin.fileName,
      filePath: group.pin.filePath,
      count: group.count,
      relations: group.relations,
      outCount: group.outCount,
      inCount: group.inCount,
    }))
    .sort(compareConnections);
}
