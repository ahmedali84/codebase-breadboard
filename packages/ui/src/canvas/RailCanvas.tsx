import React from 'react';
import type { CommunityFilterKey } from '@breadboard/core/shared';
import {
  clampRailColumns,
  groupRailRuns,
  hiddenRailAnchorId,
  hiddenSectionAnchorId,
  isSectionFoldable,
  RAIL_COLUMN_GAP,
  RAIL_COLUMN_WIDTH,
  railFoldSummary,
  railWidth,
  splitPinsIntoColumns,
  symbolAnchorId,
  type DropPosition,
  type PinView,
  type RailView,
} from './layout.js';
import {
  diffCueColor,
  diffSummaryDescription,
  diffSummarySegments,
  type DiffSummary,
} from './diff.js';
import { type CanvasScrollTarget, type CanvasWire, type Point } from './model.js';
import { elementAnchor, pinAnchor, symbolAnchor } from './measure.js';
import {
  EMPTY_CANVAS_SEARCH_HIGHLIGHTS,
  EMPTY_SEARCH_PEEK,
  fileMatchId,
  highlightRanges,
  railMatchId,
  searchSectionKey,
  sectionMatchId,
  symbolMatchId,
  type CanvasSearchHighlights,
  type SearchPeekState,
} from './search.js';
import { HighlightedText } from '../HighlightedText.js';
import { PinRow, type PinDragController } from './PinRow.js';
import { WireLayer } from './WireLayer.js';

export type { CanvasScrollTarget } from './model.js';

export type CenterPulsePhase = 'a' | 'b';

export interface CenterPulseState {
  readonly key: string;
  readonly phase: CenterPulsePhase;
}

export interface RailCanvasProps {
  readonly rails: readonly RailView[];
  readonly selection: readonly string[];
  readonly connectedIds: ReadonlySet<string>;
  readonly muteUnrelatedPins: boolean;
  readonly symbolSelection: readonly string[];
  readonly activeSymbolId: string | null;
  readonly connectedSymbolIds: ReadonlySet<string>;
  readonly muteInactiveSymbols: boolean;
  readonly activeId: string | null;
  /** Non-empty when one or more communities are isolated in the Legend (other pins turn grey). */
  readonly isolatedCommunities?: ReadonlySet<CommunityFilterKey>;
  readonly focusMode: boolean;
  readonly focusPinSeedIds: ReadonlySet<string>;
  readonly focusSymbolSeedIds: ReadonlySet<string>;
  readonly inspectedPinId: string | null;
  readonly inspectedSymbolId: string | null;
  readonly protectedPinIds: ReadonlySet<string>;
  readonly protectedOwnerSymbolIds: ReadonlySet<string>;
  readonly searchHighlights?: CanvasSearchHighlights;
  readonly searchPeek?: SearchPeekState;
  readonly scrollTarget?: CanvasScrollTarget | null;
  readonly centerPulse?: CenterPulseState | null;
  readonly onScrollToPoint?: (point: Point, topInset: number) => void;
  readonly wires: readonly CanvasWire[];
  readonly hiddenAnchorCounts: ReadonlyMap<string, number>;
  readonly contentRef: React.RefObject<HTMLDivElement>;
  readonly contentSize: { readonly width: number; readonly height: number };
  readonly onPinPress: (id: string, additive: boolean) => void;
  readonly onPinToggle: (id: string) => void;
  readonly onPinContextMenu: (id: string, event: React.MouseEvent<HTMLButtonElement>) => void;
  readonly onSymbolPress: (id: string, additive: boolean) => void;
  readonly onSymbolToggle: (id: string) => void;
  readonly onSymbolContextMenu: (
    id: string,
    event: React.MouseEvent<HTMLButtonElement>,
  ) => void;
  readonly onReorderRail: (fromId: string, toId: string, position: DropPosition) => void;
  readonly onReorderPin: (
    railId: string,
    sectionId: string,
    fromId: string,
    toId: string,
    position: DropPosition,
  ) => void;
  readonly onSetRailColumns: (railId: string, columns: number) => void;
  readonly onSetRailHidden: (railId: string, hidden: boolean) => void;
  readonly onSetRailSectionsFolded: (
    railId: string,
    sectionIds: readonly string[],
    folded: boolean,
  ) => void;
  readonly onSetSectionFolded: (railId: string, sectionId: string, folded: boolean) => void;
}

interface PinDrag {
  readonly railId: string;
  readonly sectionId: string;
  readonly pinId: string;
}

interface PinDrop {
  readonly pinId: string;
  readonly position: DropPosition;
}

interface RailDrop {
  readonly railId: string;
  readonly position: DropPosition;
}

interface RailResize {
  readonly railId: string;
  readonly startX: number;
  readonly startColumns: number;
  readonly targetColumns: number;
}

function anchorsEqual(a: ReadonlyMap<string, Point>, b: ReadonlyMap<string, Point>): boolean {
  if (a.size !== b.size) return false;
  for (const [id, point] of a) {
    const other = b.get(id);
    if (!other || Math.abs(other.x - point.x) > 0.5 || Math.abs(other.y - point.y) > 0.5) return false;
  }
  return true;
}

function railLabel(railId: string, label: string): string {
  return railId === '(root)' ? 'root' : label;
}

function diffPrefix(label: string): string {
  if (label === 'added') return '+';
  if (label === 'modified') return '~';
  return '-';
}

/** A compact color bar for a hidden rail's `+` chip. */
function DiffMicroBar({ summary }: { readonly summary: DiffSummary }) {
  const segments = diffSummarySegments(summary);
  if (segments.length === 0) return null;
  return (
    <span className="bb-hidden-rail-diff" aria-hidden="true">
      {segments.map((segment) => (
        <span
          key={segment.label}
          style={{ flexGrow: segment.count, background: segment.color }}
        />
      ))}
    </span>
  );
}

/** `+A ~M -D` counts for a folded section header. */
function DiffCounts({ summary }: { readonly summary: DiffSummary }) {
  const segments = diffSummarySegments(summary);
  if (segments.length === 0) return null;
  return (
    <span
      className="bb-diffcounts"
      aria-label={`${diffSummaryDescription(summary)} changed`}
    >
      {segments.map((segment) => (
        <span key={segment.label} className={`bb-diffstat-${segment.label}`}>
          {diffPrefix(segment.label)}
          {segment.count}
        </span>
      ))}
    </span>
  );
}

function anchorIdFromTarget(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  const element = target.closest<HTMLElement>(
    '[data-bb-symbol], [data-bb-pin], [data-bb-hidden-anchor]',
  );
  if (!element) return null;
  const symbolId = element.dataset.bbSymbol;
  if (symbolId) return symbolAnchorId(symbolId);
  const pinId = element.dataset.bbPin;
  if (pinId) return pinId;
  return element.dataset.bbHiddenAnchor ?? null;
}

function horizontalDropPosition(event: React.DragEvent<HTMLElement>): DropPosition {
  const rect = event.currentTarget.getBoundingClientRect();
  return event.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
}

function verticalDropPosition(event: React.DragEvent<HTMLElement>): DropPosition {
  const row = event.currentTarget.querySelector<HTMLElement>('.bb-pin') ?? event.currentTarget;
  const rect = row.getBoundingClientRect();
  return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
}

/**
 * Rails, subdir sections and pins in content coordinates. The parent owns the
 * scroll viewport and zoom; this component measures pin and hidden-`+` anchors
 * for the current wires and paints the split wire underlay/overlay around the
 * rails.
 *
 * The view array is part of the anchor effect dependencies: a reorder, resize,
 * expansion or fold can move pins without changing the content size, and stale
 * anchors would leave wires pointing at the old positions.
 */
export function RailCanvas({
  rails,
  selection,
  connectedIds,
  muteUnrelatedPins,
  symbolSelection,
  activeSymbolId,
  connectedSymbolIds,
  muteInactiveSymbols,
  activeId,
  isolatedCommunities,
  focusMode,
  focusPinSeedIds,
  focusSymbolSeedIds,
  inspectedPinId,
  inspectedSymbolId,
  protectedPinIds,
  protectedOwnerSymbolIds,
  searchHighlights = EMPTY_CANVAS_SEARCH_HIGHLIGHTS,
  searchPeek = EMPTY_SEARCH_PEEK,
  scrollTarget = null,
  centerPulse = null,
  onScrollToPoint,
  wires,
  hiddenAnchorCounts,
  contentRef,
  contentSize,
  onPinPress,
  onPinToggle,
  onPinContextMenu,
  onSymbolPress,
  onSymbolToggle,
  onSymbolContextMenu,
  onReorderRail,
  onReorderPin,
  onSetRailColumns,
  onSetRailHidden,
  onSetRailSectionsFolded,
  onSetSectionFolded,
}: RailCanvasProps) {
  const pinElements = React.useRef(new Map<string, HTMLButtonElement>());
  const symbolElements = React.useRef(new Map<string, HTMLButtonElement>());
  const hiddenElements = React.useRef(new Map<string, HTMLElement>());
  const railHeadElements = React.useRef(new Map<string, HTMLElement>());
  const sectionHeadElements = React.useRef(new Map<string, HTMLElement>());
  const lastScrolledNonceRef = React.useRef<number>(0);
  const [anchors, setAnchors] = React.useState<ReadonlyMap<string, Point>>(() => new Map());
  const [draggedRailId, setDraggedRailId] = React.useState<string | null>(null);
  const [railDrop, setRailDrop] = React.useState<RailDrop | null>(null);
  const [pinDrag, setPinDrag] = React.useState<PinDrag | null>(null);
  const [pinDrop, setPinDrop] = React.useState<PinDrop | null>(null);
  const [resize, setResize] = React.useState<RailResize | null>(null);
  const [hoveredAnchorId, setHoveredAnchorId] = React.useState<string | null>(null);
  const pinDragRef = React.useRef<PinDrag | null>(null);

  const registerPin = React.useCallback((id: string, element: HTMLButtonElement | null) => {
    if (element) pinElements.current.set(id, element);
    else pinElements.current.delete(id);
  }, []);

  const registerSymbol = React.useCallback((id: string, element: HTMLButtonElement | null) => {
    const key = symbolAnchorId(id);
    if (element) symbolElements.current.set(key, element);
    else symbolElements.current.delete(key);
  }, []);

  const registerHiddenAnchor = React.useCallback((id: string, element: HTMLElement | null) => {
    if (element) hiddenElements.current.set(id, element);
    else hiddenElements.current.delete(id);
  }, []);

  const registerRailHead = React.useCallback((id: string, element: HTMLElement | null) => {
    if (element) railHeadElements.current.set(id, element);
    else railHeadElements.current.delete(id);
  }, []);

  const registerSectionHead = React.useCallback((key: string, element: HTMLElement | null) => {
    if (element) sectionHeadElements.current.set(key, element);
    else sectionHeadElements.current.delete(key);
  }, []);

  const selectionSet = React.useMemo(() => new Set(selection), [selection]);
  const symbolSelectionSet = React.useMemo(() => new Set(symbolSelection), [symbolSelection]);
  const railItems = React.useMemo(() => groupRailRuns(rails), [rails]);
  const wireAnchorIds = React.useMemo(() => {
    const ids = new Set<string>();
    for (const wire of wires) {
      ids.add(wire.from);
      ids.add(wire.to);
    }
    return ids;
  }, [wires]);
  const activeHoveredAnchorId =
    draggedRailId === null &&
    pinDrag === null &&
    resize === null &&
    hoveredAnchorId !== null &&
    wireAnchorIds.has(hoveredAnchorId)
      ? hoveredAnchorId
      : null;

  const handleRailsMouseOver = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const candidate = anchorIdFromTarget(event.target);
      const next = candidate !== null && wireAnchorIds.has(candidate) ? candidate : null;
      setHoveredAnchorId((previous) => (previous === next ? previous : next));
    },
    [wireAnchorIds],
  );

  const handleRailsMouseLeave = React.useCallback(() => {
    setHoveredAnchorId((previous) => (previous === null ? previous : null));
  }, []);

  const resetDrag = React.useCallback(() => {
    pinDragRef.current = null;
    setDraggedRailId(null);
    setRailDrop(null);
    setPinDrag(null);
    setPinDrop(null);
  }, []);

  const pinDnd = React.useMemo<PinDragController>(
    () => ({
      start(railId, sectionId, pinId, event) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', pinId);
        const drag = { railId, sectionId, pinId };
        pinDragRef.current = drag;
        setDraggedRailId(null);
        setRailDrop(null);
        setPinDrop(null);
        setPinDrag(drag);
      },
      end: resetDrag,
      over(railId, sectionId, pinId, event) {
        const drag = pinDragRef.current;
        if (!drag || drag.railId !== railId || drag.sectionId !== sectionId || drag.pinId === pinId) {
          return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const position = verticalDropPosition(event);
        setPinDrop((previous) =>
          previous?.pinId === pinId && previous.position === position
            ? previous
            : { pinId, position },
        );
      },
      leave(pinId, event) {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setPinDrop((previous) => (previous?.pinId === pinId ? null : previous));
      },
      drop(railId, sectionId, pinId, event) {
        const drag = pinDragRef.current;
        if (!drag || drag.railId !== railId || drag.sectionId !== sectionId || drag.pinId === pinId) {
          return;
        }
        event.preventDefault();
        onReorderPin(drag.railId, drag.sectionId, drag.pinId, pinId, verticalDropPosition(event));
        resetDrag();
      },
    }),
    [onReorderPin, resetDrag],
  );

  React.useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content || contentSize.width <= 0 || contentSize.height <= 0) {
      setAnchors((previous) => (previous.size === 0 ? previous : new Map()));
      return;
    }

    const next = new Map<string, Point>();
    const ids = new Set<string>();
    for (const wire of wires) {
      ids.add(wire.from);
      ids.add(wire.to);
    }

    for (const id of ids) {
      const pin = pinElements.current.get(id);
      const symbol = symbolElements.current.get(id);
      const hidden = hiddenElements.current.get(id);
      const anchor = pin
        ? pinAnchor(pin, content)
        : symbol
          ? symbolAnchor(symbol, content)
          : hidden
            ? elementAnchor(hidden, content)
            : null;
      if (anchor) next.set(id, anchor);
    }

    setAnchors((previous) => (anchorsEqual(previous, next) ? previous : next));
  }, [contentRef, contentSize.width, contentSize.height, wires, rails]);

  // Smoothly pan the canvas to a search match or explicitly centered node once
  // its DOM element is mounted and laid out. Keyed by a monotonic nonce so
  // manual scrolling is never overridden on unrelated re-renders and older
  // requests can never replay.
  React.useLayoutEffect(() => {
    if (!scrollTarget || !onScrollToPoint) return;
    if (scrollTarget.nonce <= lastScrolledNonceRef.current) return;
    const content = contentRef.current;
    if (!content) return;

    const { key, nonce, topInset } = scrollTarget;
    let targetEl: HTMLElement | undefined;
    if (key.startsWith('file:')) {
      targetEl = pinElements.current.get(key.slice(5));
    } else if (key.startsWith('symbol:')) {
      targetEl = symbolElements.current.get(symbolAnchorId(key.slice(7)));
    } else if (key.startsWith('rail:')) {
      const railId = key.slice(5);
      targetEl =
        railHeadElements.current.get(railId) ??
        hiddenElements.current.get(hiddenRailAnchorId(railId));
    } else if (key.startsWith('section:')) {
      targetEl = sectionHeadElements.current.get(key.slice(8));
    }

    if (!targetEl) return;
    const point = elementAnchor(targetEl, content);
    if (!point) return;
    lastScrolledNonceRef.current = nonce;
    onScrollToPoint(point, topInset);
  }, [scrollTarget, onScrollToPoint, contentRef, rails]);

  const renderPin = (rail: RailView, sectionId: string, pinView: PinView) => {
    const pinDropPosition =
      pinDrag &&
      pinDrag.railId === rail.id &&
      pinDrag.sectionId === sectionId &&
      pinDrop?.pinId === pinView.pin.id
        ? pinDrop.position
        : null;

    const liftMuteForSearch =
      searchHighlights.matchedPinIds.has(pinView.pin.id) ||
      searchHighlights.pinsWithNestedMatches.has(pinView.pin.id) ||
      searchHighlights.activeKey === fileMatchId(pinView.pin.id) ||
      searchPeek.pinId === pinView.pin.id;

    const pinMuted =
      !focusMode &&
      muteUnrelatedPins &&
      !selectionSet.has(pinView.pin.id) &&
      !connectedIds.has(pinView.pin.id) &&
      !liftMuteForSearch;

    const hasCommunityIsolation =
      pinView.pin.diffStatus === undefined &&
      isolatedCommunities !== undefined &&
      isolatedCommunities.size > 0;
    const communityIsolated =
      hasCommunityIsolation && isolatedCommunities.has(pinView.pin.community);
    const communityDimmed = hasCommunityIsolation && !communityIsolated;

    const centerPulsePhase =
      centerPulse && centerPulse.key === fileMatchId(pinView.pin.id) ? centerPulse.phase : null;
    const centerPulseSymbol =
      centerPulse &&
      pinView.nodeState === 'expanded' &&
      centerPulse.key.startsWith('symbol:') &&
      pinView.symbols.some((symbol) => symbolMatchId(symbol.id) === centerPulse.key)
        ? { id: centerPulse.key.slice(7), phase: centerPulse.phase }
        : null;

    return (
      <PinRow
        key={pinView.pin.id}
        pin={pinView.pin}
        nodeState={pinView.nodeState}
        symbols={pinView.symbols}
        expandedSymbolIds={pinView.expandedSymbolIds}
        hiddenSymbolCount={pinView.hiddenSymbolCount}
        selected={selectionSet.has(pinView.pin.id)}
        active={pinView.pin.id === activeId}
        muted={pinMuted}
        communityDimmed={communityDimmed}
        communityIsolated={communityIsolated}
        focusMode={focusMode}
        isFocusSeed={focusPinSeedIds.has(pinView.pin.id)}
        isInspected={inspectedPinId === pinView.pin.id}
        collapseProtected={focusMode && protectedPinIds.has(pinView.pin.id)}
        focusSymbolSeedIds={focusSymbolSeedIds}
        inspectedSymbolId={inspectedSymbolId}
        protectedOwnerSymbolIds={protectedOwnerSymbolIds}
        searchHighlights={searchHighlights}
        searchPeek={searchPeek}
        centerPulsePhase={centerPulsePhase}
        centerPulseSymbol={centerPulseSymbol}
        dragging={!focusMode && pinDrag?.pinId === pinView.pin.id}
        dropPosition={focusMode ? null : pinDropPosition}
        railId={rail.id}
        sectionId={sectionId}
        dnd={pinDnd}
        register={registerPin}
        onPress={onPinPress}
        onToggle={onPinToggle}
        onContextMenu={onPinContextMenu}
        symbolSelection={symbolSelectionSet}
        activeSymbolId={activeSymbolId}
        connectedSymbolIds={connectedSymbolIds}
        muteInactiveSymbols={!focusMode && muteInactiveSymbols && !pinMuted}
        onSymbolPress={onSymbolPress}
        onSymbolToggle={onSymbolToggle}
        onSymbolContextMenu={onSymbolContextMenu}
        registerSymbol={registerSymbol}
      />
    );
  };

  return (
    <>
      <div
        className="bb-rails"
        onMouseOver={handleRailsMouseOver}
        onMouseLeave={handleRailsMouseLeave}
      >
        {railItems.map((item) => {
          if (item.kind === 'hidden') {
            return (
              <div className="bb-hidden-run" key={`hidden:${item.rails.map((rail) => rail.id).join('|')}`}>
                {item.rails.map((rail) => {
                  const anchorId = hiddenRailAnchorId(rail.id);
                  const count = hiddenAnchorCounts.get(anchorId) ?? 0;
                  const searchMatchCount = searchHighlights.hiddenRailMatchCounts.get(rail.id) ?? 0;
                  const summary = rail.diffSummary;
                  const cue = diffCueColor(summary);
                  return (
                    <button
                      type="button"
                      className="bb-hidden-rail"
                      key={rail.id}
                      data-bb-hidden-anchor={anchorId}
                      data-bb-search-match={searchMatchCount > 0 ? 'true' : undefined}
                      style={cue ? { borderColor: cue } : undefined}
                      title={`Show ${railLabel(rail.id, rail.label)} · ${rail.fileCount} files${
                        count > 0 ? ` · ${count} links` : ''
                      }${
                        searchMatchCount > 0
                          ? ` · ${searchMatchCount} search ${searchMatchCount === 1 ? 'match' : 'matches'}`
                          : ''
                      }${
                        summary.changed > 0
                          ? ` · ${diffSummaryDescription(summary)} changed`
                          : ''
                      }`}
                      aria-label={`Show ${railLabel(rail.id, rail.label)}${
                        summary.changed > 0
                          ? `, ${diffSummaryDescription(summary)} changed`
                          : ''
                      }`}
                      ref={(element) => {
                        registerHiddenAnchor(anchorId, element);
                      }}
                      onClick={() => onSetRailHidden(rail.id, false)}
                    >
                      <span aria-hidden="true">+</span>
                      {count > 0 ? <span className="bb-hidden-count">{count}</span> : null}
                      {searchMatchCount > 0 ? (
                        <span className="bb-search-badge bb-hidden-search-count">
                          {searchMatchCount}
                        </span>
                      ) : null}
                      <DiffMicroBar summary={summary} />
                    </button>
                  );
                })}
              </div>
            );
          }

          const rail = item.rail;
          const railDropPosition =
            draggedRailId && railDrop?.railId === rail.id ? railDrop.position : null;
          const railClass = [
            'bb-rail',
            draggedRailId === rail.id ? 'bb-dragging' : '',
            railDropPosition ? `bb-drop-${railDropPosition}` : '',
          ]
            .filter(Boolean)
            .join(' ');
          const width = railWidth(rail.columns);
          const resizeTarget = resize?.railId === rail.id ? railWidth(resize.targetColumns) : null;
          const fold = railFoldSummary(rail);
          const foldAction = fold.action;
          const foldCount = fold.sectionIds.length;
          const foldTitle =
            foldAction === null
              ? ''
              : `${foldAction === 'collapse' ? 'Collapse' : 'Expand'} all ${foldCount} subfolder section${
                  foldCount === 1 ? '' : 's'
                } in ${railLabel(rail.id, rail.label)}`;

          const visibleRailPins = rail.sections.reduce(
            (total, section) => total + section.pins.length,
            0,
          );
          const railCountLabel =
            focusMode && visibleRailPins < rail.fileCount
              ? `${visibleRailPins}/${rail.fileCount}`
              : String(rail.fileCount);

          const displayRailName = railLabel(rail.id, rail.label);
          const isRailSearchMatch = searchHighlights.matchedRailIds.has(rail.id);
          const isRailSearchCurrent = searchHighlights.activeKey === railMatchId(rail.id);
          const isRailSearchPeek = searchPeek.railId === rail.id;
          const railNameRanges =
            isRailSearchMatch && searchHighlights.needle
              ? highlightRanges(displayRailName, searchHighlights.needle)
              : [];

          return (
            <div
              className={railClass}
              key={rail.id}
              data-bb-rail={rail.id}
              data-bb-search-peek={isRailSearchPeek ? 'true' : undefined}
              style={{ width, flexBasis: width }}
              onDragOver={
                focusMode
                  ? undefined
                  : (event) => {
                      if (!draggedRailId || draggedRailId === rail.id) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = 'move';
                      const position = horizontalDropPosition(event);
                      setRailDrop((previous) =>
                        previous?.railId === rail.id && previous.position === position
                          ? previous
                          : { railId: rail.id, position },
                      );
                    }
              }
              onDragLeave={
                focusMode
                  ? undefined
                  : (event) => {
                      if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                      setRailDrop((previous) => (previous?.railId === rail.id ? null : previous));
                    }
              }
              onDrop={
                focusMode
                  ? undefined
                  : (event) => {
                      if (!draggedRailId || draggedRailId === rail.id) return;
                      event.preventDefault();
                      onReorderRail(draggedRailId, rail.id, horizontalDropPosition(event));
                      resetDrag();
                    }
              }
            >
              <div
                className="bb-rail-head"
                data-bb-search-match={isRailSearchMatch ? 'true' : undefined}
                data-bb-search-current={isRailSearchCurrent ? 'true' : undefined}
                ref={(element) => {
                  registerRailHead(rail.id, element);
                }}
              >
                <div
                  className={focusMode ? 'bb-rail-grip bb-rail-grip-static' : 'bb-rail-grip'}
                  draggable={!focusMode}
                  title={
                    focusMode
                      ? `Showing ${visibleRailPins} of ${rail.fileCount} files in ${displayRailName}`
                      : `${rail.fileCount} files · ${rail.symbolCount} symbols · ${rail.orphanCount} orphans · drag to reorder`
                  }
                  onDragStart={
                    focusMode
                      ? undefined
                      : (event) => {
                          event.dataTransfer.effectAllowed = 'move';
                          event.dataTransfer.setData('text/plain', rail.id);
                          pinDragRef.current = null;
                          setPinDrag(null);
                          setPinDrop(null);
                          setRailDrop(null);
                          setDraggedRailId(rail.id);
                        }
                  }
                  onDragEnd={focusMode ? undefined : resetDrag}
                >
                  <span className="bb-rail-name">
                    {railNameRanges.length > 0 ? (
                      <HighlightedText text={displayRailName} ranges={railNameRanges} />
                    ) : (
                      displayRailName
                    )}
                  </span>
                  {isRailSearchPeek ? (
                    <span className="bb-peek-tag" title="Temporarily peeking hidden rail">
                      peek
                    </span>
                  ) : null}
                  <span className="bb-rail-count">{railCountLabel}</span>
                  {rail.columns > 1 ? <span className="bb-badge">{rail.columns}×</span> : null}
                </div>
                {!focusMode && foldAction !== null ? (
                  <button
                    type="button"
                    className="bb-rail-fold-all"
                    title={foldTitle}
                    aria-label={foldTitle}
                    onClick={() =>
                      onSetRailSectionsFolded(rail.id, fold.sectionIds, foldAction === 'collapse')
                    }
                  >
                    {foldAction === 'collapse' ? 'Collapse' : 'Expand'}
                  </button>
                ) : null}
                {!focusMode ? (
                  <button
                    type="button"
                    className="bb-rail-hide"
                    title={`Hide ${railLabel(rail.id, rail.label)}`}
                    aria-label={`Hide ${railLabel(rail.id, rail.label)}`}
                    onClick={() => onSetRailHidden(rail.id, true)}
                  >
                    Hide
                  </button>
                ) : null}
              </div>
              <div className="bb-rail-body">
                {rail.sections.map((section) => {
                  const foldable = isSectionFoldable(section.id);
                  const secKey = searchSectionKey(rail.id, section.id);
                  const sectionHiddenAnchor = hiddenSectionAnchorId(rail.id, section.id);
                  const sectionCount = hiddenAnchorCounts.get(sectionHiddenAnchor) ?? 0;
                  const sectionSearchMatchCount =
                    searchHighlights.foldedSectionMatchCounts.get(secKey) ?? 0;
                  const isSectionSearchMatch = searchHighlights.matchedSectionKeys.has(secKey);
                  const isSectionSearchCurrent =
                    searchHighlights.activeKey === sectionMatchId(rail.id, section.id);
                  const isSectionSearchPeek = searchPeek.sectionKey === secKey;
                  const sectionLabelRanges =
                    isSectionSearchMatch && searchHighlights.needle
                      ? highlightRanges(section.label, searchHighlights.needle)
                      : [];
                  const summary = section.diffSummary;
                  const cue = section.folded ? diffCueColor(summary) : null;
                  const headTitle = [
                    section.label,
                    sectionCount > 0 ? `${sectionCount} hidden links` : '',
                    sectionSearchMatchCount > 0
                      ? `${sectionSearchMatchCount} search ${
                          sectionSearchMatchCount === 1 ? 'match' : 'matches'
                        } inside`
                      : '',
                    section.folded && summary.changed > 0
                      ? `${diffSummaryDescription(summary)} changed`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ');

                  return (
                    <div
                      className="bb-section"
                      key={section.id}
                      data-bb-search-peek={isSectionSearchPeek ? 'true' : undefined}
                    >
                      {foldable ? (
                        <div
                          className="bb-section-head"
                          title={headTitle}
                          data-bb-search-match={isSectionSearchMatch ? 'true' : undefined}
                          data-bb-search-current={isSectionSearchCurrent ? 'true' : undefined}
                          ref={(element) => {
                            registerSectionHead(secKey, element);
                          }}
                        >
                          <button
                            type="button"
                            className={`bb-section-fold${cue ? ' bb-section-fold-cue' : ''}`}
                            data-bb-hidden-anchor={section.folded ? sectionHiddenAnchor : undefined}
                            disabled={focusMode && !section.folded}
                            style={cue ? { borderColor: cue } : undefined}
                            aria-expanded={!section.folded}
                            aria-label={
                              section.folded
                                ? `Unfold ${section.label}${
                                    summary.changed > 0
                                      ? `, ${diffSummaryDescription(summary)} changed`
                                      : ''
                                  }`
                                : `Fold ${section.label}`
                            }
                            title={
                              section.folded
                                ? 'Unfold section'
                                : focusMode
                                  ? 'Exit Focus mode to fold section'
                                  : 'Fold section'
                            }
                            ref={(element) => {
                              if (section.folded) registerHiddenAnchor(sectionHiddenAnchor, element);
                            }}
                            onClick={
                              focusMode && !section.folded
                                ? undefined
                                : () => onSetSectionFolded(rail.id, section.id, !section.folded)
                            }
                          >
                            {section.folded ? '+' : '−'}
                          </button>
                          <span className="bb-section-label">
                            /
                            {sectionLabelRanges.length > 0 ? (
                              <HighlightedText text={section.label} ranges={sectionLabelRanges} />
                            ) : (
                              section.label
                            )}
                          </span>
                          {isSectionSearchPeek ? (
                            <span className="bb-peek-tag" title="Temporarily peeking folded section">
                              peek
                            </span>
                          ) : null}
                          {section.folded ? (
                            <span className="bb-section-count">
                              {section.fileCount} files
                              {sectionCount > 0 ? (
                                <span className="bb-hidden-count">{sectionCount}</span>
                              ) : null}
                              {sectionSearchMatchCount > 0 ? (
                                <span className="bb-search-badge">{sectionSearchMatchCount}</span>
                              ) : null}
                              <DiffCounts summary={summary} />
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                      {section.folded ? null : (
                        <div className="bb-pin-columns">
                          {splitPinsIntoColumns(section.pins, rail.columns).map((column, columnIndex) => (
                            <div className="bb-pin-column" key={columnIndex}>
                              {column.map((pinView) => renderPin(rail, section.id, pinView))}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {!focusMode ? (
                <div
                  className="bb-rail-resize"
                  title="Drag to add or remove file columns"
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    event.preventDefault();
                    event.stopPropagation();
                    event.currentTarget.setPointerCapture(event.pointerId);
                    setResize({
                      railId: rail.id,
                      startX: event.clientX,
                      startColumns: rail.columns,
                      targetColumns: rail.columns,
                    });
                  }}
                  onPointerMove={(event) => {
                    if (!resize || resize.railId !== rail.id) return;
                    const step = RAIL_COLUMN_WIDTH + RAIL_COLUMN_GAP;
                    const target = clampRailColumns(
                      resize.startColumns + Math.round((event.clientX - resize.startX) / step),
                    );
                    if (target !== resize.targetColumns) {
                      setResize({ ...resize, targetColumns: target });
                    }
                  }}
                  onPointerUp={(event) => {
                    if (!resize || resize.railId !== rail.id) return;
                    const target = resize.targetColumns;
                    setResize(null);
                    if (target !== rail.columns) onSetRailColumns(rail.id, target);
                    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                      event.currentTarget.releasePointerCapture(event.pointerId);
                    }
                  }}
                  onPointerCancel={() => setResize(null)}
                />
              ) : null}
              {!focusMode && resizeTarget ? (
                <div
                  className="bb-rail-resize-guide"
                  style={{ left: resizeTarget - 2 }}
                  aria-hidden="true"
                />
              ) : null}
            </div>
          );
        })}
      </div>
      <WireLayer
        wires={wires}
        anchors={anchors}
        width={contentSize.width}
        height={contentSize.height}
        hoveredAnchorId={activeHoveredAnchorId}
      />
    </>
  );
}
