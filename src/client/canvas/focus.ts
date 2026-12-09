import {
  symbolDisplayName,
  type BreadboardPin,
  type BreadboardSymbol,
} from '../../shared/types.js';
import {
  hiddenRailAnchorId,
  hiddenSectionAnchorId,
  type PinView,
  type RailView,
  type SectionView,
} from './layout.js';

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
