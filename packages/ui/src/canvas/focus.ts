import {
  symbolDisplayName,
  type BreadboardPin,
  type BreadboardSymbol,
} from '@breadboard/core/shared';
import {
  hiddenRailAnchorId,
  hiddenSectionAnchorId,
  renderedSymbolIds,
  type PinView,
  type RailView,
  type SectionView,
} from './layout.js';

export const MAX_FOCUS_HISTORY = 20;

export type FocusMode = 'files' | 'symbols';

/** Ephemeral frozen slice specification for Focus mode (never persisted). */
export interface FocusSession {
  readonly mode: FocusMode;
  readonly seedIds: readonly string[];
  readonly activeSeedId: string;
}

/** One visible node being inspected inside Focus mode without changing wires. */
export type FocusInspectTarget =
  | { readonly kind: 'file'; readonly id: string }
  | { readonly kind: 'symbol'; readonly id: string };

export interface FocusFilterInput {
  readonly rails: readonly RailView[];
  readonly mode: FocusMode;
  /** Non-muted file pin ids (seed + connected pins, or parent pins of active/connected symbols). */
  readonly visiblePinIds: ReadonlySet<string>;
  /** Non-muted symbol ids in symbol focus mode; ignored in file focus mode. */
  readonly visibleSymbolIds: ReadonlySet<string>;
  /** Active wire counts landing on hidden rails and folded sections. */
  readonly hiddenAnchorCounts: ReadonlyMap<string, number>;
}

export interface FocusedRailResult {
  readonly rails: readonly RailView[];
  /** Number of unfolded file pins remaining in the focused slice. */
  readonly visibleFileCount: number;
  /** Number of hidden-rail / folded-section `+` anchors retained for active wires. */
  readonly hiddenAnchorCount: number;
}

/** Create a FocusSession from the current selection, or null when nothing is selected. */
export function createFocusSession(
  mode: FocusMode,
  selectionIds: readonly string[],
  activeId: string | null,
): FocusSession | null {
  if (selectionIds.length === 0) return null;
  const activeSeedId =
    activeId !== null && selectionIds.includes(activeId)
      ? activeId
      : selectionIds[selectionIds.length - 1]!;
  return {
    mode,
    seedIds: [...selectionIds],
    activeSeedId,
  };
}

/** Default inspect target matching a FocusSession's active seed. */
export function defaultFocusInspect(session: FocusSession): FocusInspectTarget {
  return {
    kind: session.mode === 'symbols' ? 'symbol' : 'file',
    id: session.activeSeedId,
  };
}

/**
 * Drop seed ids that vanished after a graph refresh or layout change.
 * Returns null if no valid seed remains (signaling the tab to exit Focus mode).
 */
export function pruneFocusSession(
  session: FocusSession,
  hasPin: (id: string) => boolean,
  hasVisibleSymbol: (id: string) => boolean,
): FocusSession | null {
  const valid =
    session.mode === 'symbols'
      ? session.seedIds.filter(hasVisibleSymbol)
      : session.seedIds.filter(hasPin);
  if (valid.length === 0) return null;
  const activeSeedId = valid.includes(session.activeSeedId)
    ? session.activeSeedId
    : valid[valid.length - 1]!;
  if (valid.length === session.seedIds.length && activeSeedId === session.activeSeedId) {
    return session;
  }
  return {
    mode: session.mode,
    seedIds: valid,
    activeSeedId,
  };
}

/** File pin ids that remain unmuted (and therefore visible) in Focus mode. */
export function focusedVisiblePinIds(
  mode: FocusMode,
  seedIds: readonly string[],
  connectedIds: ReadonlySet<string>,
): ReadonlySet<string> {
  if (mode === 'symbols') return connectedIds;
  const ids = new Set<string>(connectedIds);
  for (const id of seedIds) ids.add(id);
  return ids;
}

/** Containers that cannot be collapsed while focused because they hold a focus seed. */
export interface FocusProtectedContainers {
  readonly pinIds: ReadonlySet<string>;
  readonly ownerSymbolIds: ReadonlySet<string>;
}

const EMPTY_SET: ReadonlySet<string> = new Set();
const EMPTY_PROTECTED: FocusProtectedContainers = {
  pinIds: EMPTY_SET,
  ownerSymbolIds: EMPTY_SET,
};

/** Whether the given node is one of the frozen focus seeds. */
export function isFocusSeed(
  session: FocusSession | null,
  kind: 'file' | 'symbol',
  id: string,
): boolean {
  if (!session) return false;
  if (kind === 'file' && session.mode !== 'files') return false;
  if (kind === 'symbol' && session.mode !== 'symbols') return false;
  return session.seedIds.includes(id);
}

/** Whether the given node is the sole active focus seed (so Refocus here would be a no-op). */
export function isSingleFocusSeed(
  session: FocusSession | null,
  kind: 'file' | 'symbol',
  id: string,
): boolean {
  return session !== null && session.seedIds.length === 1 && isFocusSeed(session, kind, id);
}

function focusSessionsEqual(a: FocusSession, b: FocusSession): boolean {
  return (
    a.mode === b.mode &&
    a.activeSeedId === b.activeSeedId &&
    a.seedIds.length === b.seedIds.length &&
    a.seedIds.every((id, index) => id === b.seedIds[index])
  );
}

/** Push the previous focus session onto the bounded Back history stack. */
export function pushFocusHistory(
  history: readonly FocusSession[],
  previous: FocusSession,
  maxEntries = MAX_FOCUS_HISTORY,
): readonly FocusSession[] {
  const last = history[history.length - 1];
  if (last && focusSessionsEqual(last, previous)) return history;
  const next = [...history, previous];
  return next.length > maxEntries ? next.slice(next.length - maxEntries) : next;
}

/**
 * Pop the most recent still-valid session from the focus history stack.
 * Vanished entries (e.g. removed after a refresh) are skipped cleanly.
 */
export function popValidFocusHistory(
  history: readonly FocusSession[],
  hasPin: (id: string) => boolean,
  hasVisibleSymbol: (id: string) => boolean,
): { readonly session: FocusSession; readonly history: readonly FocusSession[] } | null {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const candidate = pruneFocusSession(history[index]!, hasPin, hasVisibleSymbol);
    if (candidate) {
      return {
        session: candidate,
        history: history.slice(0, index),
      };
    }
  }
  return null;
}

/**
 * File pins and ancestor owner symbols that must stay expanded while focused
 * so collapsing a container inside Focus mode never hides the focus seed(s).
 *
 * File focus seeds and owner-symbol focus seeds themselves remain collapsible,
 * because collapsing a container keeps its own row visible.
 */
export function focusProtectedContainers(
  session: FocusSession | null,
  symbolsById: ReadonlyMap<string, { readonly pin: BreadboardPin; readonly symbol: BreadboardSymbol }>,
): FocusProtectedContainers {
  if (!session || session.mode !== 'symbols') return EMPTY_PROTECTED;
  const pinIds = new Set<string>();
  const ownerSymbolIds = new Set<string>();

  for (const seedId of session.seedIds) {
    const entry = symbolsById.get(seedId);
    if (!entry) continue;
    pinIds.add(entry.pin.id);

    let parentId = entry.symbol.parentId;
    const seen = new Set<string>([seedId]);
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
      ownerSymbolIds.add(parentId);
      parentId = symbolsById.get(parentId)?.symbol.parentId;
    }
  }

  return { pinIds, ownerSymbolIds };
}

/**
 * Resolve the active inspect target against the currently displayed focused
 * rails. If collapsing a remote file or class hides the previously inspected
 * symbol, fall back cleanly to its visible owner symbol, parent file, or the
 * focus seed.
 */
export function resolveVisibleFocusInspect(
  session: FocusSession,
  inspect: FocusInspectTarget | null,
  displayedRails: readonly RailView[],
  symbolsById: ReadonlyMap<string, { readonly pin: BreadboardPin; readonly symbol: BreadboardSymbol }>,
): FocusInspectTarget {
  if (!inspect) return defaultFocusInspect(session);

  const visiblePins = new Set<string>();
  for (const rail of displayedRails) {
    if (rail.hidden) continue;
    for (const section of rail.sections) {
      if (section.folded) continue;
      for (const pinView of section.pins) visiblePins.add(pinView.pin.id);
    }
  }

  if (inspect.kind === 'file') {
    return visiblePins.has(inspect.id) ? inspect : defaultFocusInspect(session);
  }

  const visibleSymbols = renderedSymbolIds(displayedRails);
  if (visibleSymbols.has(inspect.id)) return inspect;

  const entry = symbolsById.get(inspect.id);
  if (entry) {
    let parentId = entry.symbol.parentId;
    const seen = new Set<string>([inspect.id]);
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
      if (visibleSymbols.has(parentId)) return { kind: 'symbol', id: parentId };
      parentId = symbolsById.get(parentId)?.symbol.parentId;
    }
    if (visiblePins.has(entry.pin.id)) return { kind: 'file', id: entry.pin.id };
  }

  return defaultFocusInspect(session);
}

/** Compact label for the Focus status strip (e.g. `get_props` or `get_props +2`). */
export function focusTargetLabel(
  session: FocusSession,
  pinsById: ReadonlyMap<string, BreadboardPin>,
  symbolsById: ReadonlyMap<string, { readonly pin: BreadboardPin; readonly symbol: BreadboardSymbol }>,
): string {
  const primary =
    session.mode === 'symbols'
      ? (() => {
          const entry = symbolsById.get(session.activeSeedId);
          return entry ? symbolDisplayName(entry.symbol) : session.activeSeedId;
        })()
      : (pinsById.get(session.activeSeedId)?.fileName ?? session.activeSeedId);
  const extra = session.seedIds.length - 1;
  return extra > 0 ? `${primary} +${extra}` : primary;
}

function filterPinSymbolsForFocus(
  pinView: PinView,
  visibleSymbolIds: ReadonlySet<string>,
): PinView {
  if (pinView.nodeState !== 'expanded' || pinView.symbols.length === 0) return pinView;
  const kept = pinView.symbols.filter((symbol) => visibleSymbolIds.has(symbol.id));
  const keptIds = new Set(kept.map((symbol) => symbol.id));
  const expandedSymbolIds = new Set<string>();
  for (const id of pinView.expandedSymbolIds) {
    if (keptIds.has(id)) expandedSymbolIds.add(id);
  }
  return {
    ...pinView,
    symbols: kept,
    expandedSymbolIds,
    hiddenSymbolCount: 0,
  };
}

/**
 * Filter the full rail presentation down to only non-muted pins, non-muted
 * symbols (in symbol focus mode), and hidden/folded anchors carrying active
 * wires. Empty sections and rails are omitted, and multi-column rails shrink
 * to the largest visible section so focused views stay compact.
 */
export function filterRailsForFocus({
  rails,
  mode,
  visiblePinIds,
  visibleSymbolIds,
  hiddenAnchorCounts,
}: FocusFilterInput): FocusedRailResult {
  const nextRails: RailView[] = [];
  let visibleFileCount = 0;
  let hiddenAnchorCount = 0;

  for (const rail of rails) {
    if (rail.hidden) {
      const anchorCount = hiddenAnchorCounts.get(hiddenRailAnchorId(rail.id)) ?? 0;
      if (anchorCount > 0) {
        nextRails.push(rail);
        hiddenAnchorCount += 1;
      }
      continue;
    }

    const nextSections: SectionView[] = [];
    let maxSectionPins = 0;

    for (const section of rail.sections) {
      if (section.folded) {
        const anchorCount =
          hiddenAnchorCounts.get(hiddenSectionAnchorId(rail.id, section.id)) ?? 0;
        if (anchorCount > 0) {
          nextSections.push(section);
          hiddenAnchorCount += 1;
        }
        continue;
      }

      const nextPins: PinView[] = [];
      for (const pinView of section.pins) {
        if (!visiblePinIds.has(pinView.pin.id)) continue;
        nextPins.push(
          mode === 'symbols'
            ? filterPinSymbolsForFocus(pinView, visibleSymbolIds)
            : pinView,
        );
      }

      if (nextPins.length === 0) continue;
      visibleFileCount += nextPins.length;
      if (nextPins.length > maxSectionPins) maxSectionPins = nextPins.length;
      nextSections.push({
        ...section,
        pins: nextPins,
      });
    }

    if (nextSections.length === 0) continue;
    const effectiveColumns = maxSectionPins > 0 ? Math.min(rail.columns, maxSectionPins) : 1;
    nextRails.push({
      ...rail,
      columns: effectiveColumns,
      sections: nextSections,
    });
  }

  return {
    rails: nextRails,
    visibleFileCount,
    hiddenAnchorCount,
  };
}
