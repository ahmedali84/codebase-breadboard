import React from 'react';
import type {
  BreadboardNodeState,
  BreadboardPin,
  BreadboardSymbol,
} from '@breadboard/core/shared';
import type { DropPosition } from './layout.js';
import { diffStatusLabel, pinTone } from './diff.js';
import { markerSize } from './model.js';
import {
  EMPTY_CANVAS_SEARCH_HIGHLIGHTS,
  EMPTY_SEARCH_PEEK,
  fileMatchId,
  highlightRanges,
  type CanvasSearchHighlights,
  type SearchPeekState,
} from './search.js';
import { HighlightedText } from '../HighlightedText.js';
import { DisclosureCaret, isCaretClick, SymbolList } from './SymbolList.js';

/** Shared drag callbacks so memoized pin rows do not take per-render closures. */
export interface PinDragController {
  readonly start: (
    railId: string,
    sectionId: string,
    pinId: string,
    event: React.DragEvent<HTMLElement>,
  ) => void;
  readonly end: () => void;
  readonly over: (
    railId: string,
    sectionId: string,
    pinId: string,
    event: React.DragEvent<HTMLElement>,
  ) => void;
  readonly leave: (pinId: string, event: React.DragEvent<HTMLElement>) => void;
  readonly drop: (
    railId: string,
    sectionId: string,
    pinId: string,
    event: React.DragEvent<HTMLElement>,
  ) => void;
}

export interface PinRowProps {
  readonly pin: BreadboardPin;
  readonly nodeState: BreadboardNodeState;
  readonly symbols: readonly BreadboardSymbol[];
  readonly expandedSymbolIds: ReadonlySet<string>;
  readonly hiddenSymbolCount: number;
  readonly selected: boolean;
  readonly active: boolean;
  readonly muted: boolean;
  readonly communityDimmed?: boolean;
  readonly communityIsolated?: boolean;
  readonly focusMode: boolean;
  readonly isFocusSeed: boolean;
  readonly isInspected: boolean;
  readonly collapseProtected: boolean;
  readonly focusSymbolSeedIds: ReadonlySet<string>;
  readonly inspectedSymbolId: string | null;
  readonly protectedOwnerSymbolIds: ReadonlySet<string>;
  readonly searchHighlights?: CanvasSearchHighlights;
  readonly searchPeek?: SearchPeekState;
  readonly centerPulsePhase?: 'a' | 'b' | null;
  readonly centerPulseSymbol?: { readonly id: string; readonly phase: 'a' | 'b' } | null;
  readonly dragging: boolean;
  readonly dropPosition: DropPosition | null;
  readonly railId: string;
  readonly sectionId: string;
  readonly dnd: PinDragController;
  readonly register: (id: string, element: HTMLButtonElement | null) => void;
  readonly onPress: (id: string, additive: boolean) => void;
  readonly onToggle: (id: string) => void;
  readonly onContextMenu: (id: string, event: React.MouseEvent<HTMLButtonElement>) => void;
  readonly symbolSelection: ReadonlySet<string>;
  readonly activeSymbolId: string | null;
  readonly connectedSymbolIds: ReadonlySet<string>;
  readonly muteInactiveSymbols: boolean;
  readonly onSymbolPress: (id: string, additive: boolean) => void;
  readonly onSymbolToggle: (id: string) => void;
  readonly onSymbolContextMenu: (
    id: string,
    event: React.MouseEvent<HTMLButtonElement>,
  ) => void;
  readonly registerSymbol: (id: string, element: HTMLButtonElement | null) => void;
}

function pinTitle(
  pin: BreadboardPin,
  nodeState: BreadboardNodeState,
  focusMode: boolean,
  collapseProtected: boolean,
): string {
  const parts = [
    pin.diffStatus ? `${pin.filePath} (${diffStatusLabel(pin.diffStatus)})` : pin.filePath,
    `${pin.symbolCount} symbols · ${pin.outDegree} out / ${pin.inDegree} in`,
  ];
  if (pin.isOrphan) parts.push('orphan (no file-level edges)');
  if (pin.symbols.length > 0) {
    if (nodeState === 'expanded' && collapseProtected) {
      parts.push('contains focused symbol');
    } else {
      parts.push(nodeState === 'collapsed' ? 'double-click to expand' : 'double-click to collapse');
    }
  }
  parts.push(focusMode ? 'click to inspect' : 'drag to reorder');
  return parts.join('\n');
}

/**
 * One file pin plus its inline symbols when expanded.
 *
 * The button remains the wire anchor and the collapse target; the inline list is
 * a sibling so the marker stays vertically centered in the fixed 26px row.
 */
const PinRow = React.memo(function PinRow({
  pin,
  nodeState,
  symbols,
  expandedSymbolIds,
  hiddenSymbolCount,
  selected,
  active,
  muted,
  communityDimmed = false,
  communityIsolated = false,
  focusMode,
  isFocusSeed,
  isInspected,
  collapseProtected,
  focusSymbolSeedIds,
  inspectedSymbolId,
  protectedOwnerSymbolIds,
  searchHighlights = EMPTY_CANVAS_SEARCH_HIGHLIGHTS,
  searchPeek = EMPTY_SEARCH_PEEK,
  centerPulsePhase = null,
  centerPulseSymbol = null,
  dragging,
  dropPosition,
  railId,
  sectionId,
  dnd,
  register,
  onPress,
  onToggle,
  onContextMenu,
  symbolSelection,
  activeSymbolId,
  connectedSymbolIds,
  muteInactiveSymbols,
  onSymbolPress,
  onSymbolToggle,
  onSymbolContextMenu,
  registerSymbol,
}: PinRowProps) {
  const size = markerSize(pin.normalizedSize);
  const tone = pinTone(pin, communityDimmed);
  const isExpandable = pin.symbols.length > 0;
  const canTogglePin = isExpandable && (nodeState === 'collapsed' || !collapseProtected);
  const isSearchMatch = searchHighlights.matchedPinIds.has(pin.id);
  const isSearchCurrent = searchHighlights.activeKey === fileMatchId(pin.id);
  const collapsedSymbolMatches = searchHighlights.collapsedPinMatchCounts.get(pin.id) ?? 0;
  const isSearchPeek = searchPeek.pinId === pin.id;
  const labelRanges =
    isSearchMatch && searchHighlights.needle
      ? highlightRanges(pin.fileName, searchHighlights.needle)
      : [];
  const setRef = React.useCallback(
    (element: HTMLButtonElement | null) => {
      register(pin.id, element);
    },
    [pin.id, register],
  );
  const markerStyle: React.CSSProperties = {
    width: size,
    height: size,
    borderColor: tone.color,
    borderStyle: tone.dashed ? 'dashed' : 'solid',
    backgroundColor: tone.filled ? `${tone.color}33` : 'transparent',
    opacity: tone.dimmed
      ? communityDimmed
        ? 0.42
        : 0.55
      : communityIsolated || pin.diffStatus !== undefined
        ? 1
        : undefined,
  };
  const unitClass = [
    'bb-pin-unit',
    muted ? 'bb-muted' : '',
    dragging ? 'bb-dragging' : '',
    dropPosition ? `bb-drop-${dropPosition}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={unitClass}
      data-bb-pin-unit={pin.id}
      data-bb-search-peek={isSearchPeek ? 'true' : undefined}
      onDragOver={
        focusMode
          ? undefined
          : (event) => {
              dnd.over(railId, sectionId, pin.id, event);
            }
      }
      onDragLeave={
        focusMode
          ? undefined
          : (event) => {
              dnd.leave(pin.id, event);
            }
      }
      onDrop={
        focusMode
          ? undefined
          : (event) => {
              dnd.drop(railId, sectionId, pin.id, event);
            }
      }
    >
      <button
        type="button"
        className={`bb-pin${pin.isOrphan ? ' bb-pin-orphan' : ''}`}
        aria-pressed={focusMode ? isFocusSeed || isInspected : selected}
        aria-expanded={isExpandable ? nodeState === 'expanded' : undefined}
        data-bb-active={!focusMode && active ? 'true' : undefined}
        data-bb-focus-seed={focusMode && isFocusSeed ? 'true' : undefined}
        data-bb-inspected={focusMode && isInspected ? 'true' : undefined}
        data-bb-search-match={isSearchMatch ? 'true' : undefined}
        data-bb-search-current={isSearchCurrent ? 'true' : undefined}
        data-bb-search-peek={isSearchPeek ? 'true' : undefined}
        data-bb-center-pulse={centerPulsePhase ?? undefined}
        data-bb-pin={pin.id}
        data-bb-node-state={isExpandable ? nodeState : undefined}
        data-bb-diff={pin.diffStatus ?? undefined}
        title={pinTitle(pin, nodeState, focusMode, collapseProtected)}
        draggable={!focusMode}
        ref={setRef}
        onDragStart={
          focusMode
            ? undefined
            : (event) => {
                dnd.start(railId, sectionId, pin.id, event);
              }
        }
        onDragEnd={focusMode ? undefined : dnd.end}
        onClick={(event) => {
          if (canTogglePin && isCaretClick(event.target)) {
            onToggle(pin.id);
            return;
          }
          onPress(pin.id, event.ctrlKey || event.metaKey);
        }}
        onDoubleClick={
          canTogglePin
            ? (event) => {
                if (isCaretClick(event.target)) return;
                onToggle(pin.id);
              }
            : undefined
        }
        onContextMenu={(event) => {
          onContextMenu(pin.id, event);
        }}
      >
        <span className="bb-row-bg" aria-hidden="true" />
        <DisclosureCaret visible={isExpandable} interactive={canTogglePin} />
        <span className="bb-pin-label">
          {labelRanges.length > 0 ? (
            <HighlightedText text={pin.fileName} ranges={labelRanges} />
          ) : (
            pin.fileName
          )}
        </span>
        {collapsedSymbolMatches > 0 ? (
          <span
            className="bb-search-badge"
            title={`${collapsedSymbolMatches} matching ${
              collapsedSymbolMatches === 1 ? 'symbol' : 'symbols'
            } inside`}
          >
            {collapsedSymbolMatches}
          </span>
        ) : null}
        <span className="bb-pin-slot" data-bb-pin-slot>
          <span className="bb-pin-marker" style={markerStyle} />
        </span>
      </button>
      {nodeState === 'expanded' ? (
        <SymbolList
          pin={pin}
          symbols={symbols}
          expandedIds={expandedSymbolIds}
          hiddenSymbolCount={hiddenSymbolCount}
          inline
          selectedIds={symbolSelection}
          activeId={activeSymbolId}
          connectedIds={connectedSymbolIds}
          muteInactive={muteInactiveSymbols}
          communityDimmed={communityDimmed}
          focusMode={focusMode}
          focusSeedIds={focusSymbolSeedIds}
          inspectedSymbolId={inspectedSymbolId}
          protectedOwnerSymbolIds={protectedOwnerSymbolIds}
          searchHighlights={searchHighlights}
          peekOwnerSymbolIds={searchPeek.ownerSymbolIds}
          centerPulseSymbol={centerPulseSymbol}
          onPress={onSymbolPress}
          onToggle={onSymbolToggle}
          onContextMenu={onSymbolContextMenu}
          register={registerSymbol}
        />
      ) : null}
    </div>
  );
});

export { PinRow };
