import React from 'react';
import {
  symbolDisplayName,
  type BreadboardDiffStatus,
  type BreadboardPin,
  type BreadboardSymbol,
} from '@breadboard/core/shared';
import { diffStatusLabel, symbolTone } from './diff.js';
import { markerSize } from './model.js';
import {
  EMPTY_CANVAS_SEARCH_HIGHLIGHTS,
  highlightRanges,
  symbolMatchId,
  type CanvasSearchHighlights,
} from './search.js';
import { HighlightedText } from '../HighlightedText.js';

export interface SymbolListProps {
  readonly pin: Pick<BreadboardPin, 'communityColor' | 'diffStatus'>;
  readonly symbols: readonly BreadboardSymbol[];
  readonly expandedIds: ReadonlySet<string>;
  readonly hiddenSymbolCount: number;
  /** Render as an indented list under an expanded pin. */
  readonly inline?: boolean;
  readonly selectedIds: ReadonlySet<string>;
  readonly activeId: string | null;
  readonly connectedIds: ReadonlySet<string>;
  readonly muteInactive: boolean;
  /** True when another community is isolated in Map mode (desaturates markers to grey). */
  readonly communityDimmed?: boolean;
  readonly focusMode?: boolean;
  readonly focusSeedIds?: ReadonlySet<string>;
  readonly inspectedSymbolId?: string | null;
  readonly protectedOwnerSymbolIds?: ReadonlySet<string>;
  readonly searchHighlights?: CanvasSearchHighlights;
  readonly peekOwnerSymbolIds?: ReadonlySet<string>;
  readonly centerPulseSymbol?: { readonly id: string; readonly phase: 'a' | 'b' } | null;
  readonly onPress: (id: string, additive: boolean) => void;
  readonly onToggle: (id: string) => void;
  readonly onContextMenu: (id: string, event: React.MouseEvent<HTMLButtonElement>) => void;
  readonly register: (id: string, element: HTMLButtonElement | null) => void;
}

function symbolTitle(
  symbol: BreadboardSymbol,
  diffStatus: BreadboardDiffStatus | undefined,
  expanded: boolean,
  focusMode: boolean,
  collapseProtected: boolean,
): string {
  const displayName = symbolDisplayName(symbol);
  const parts = [
    diffStatus ? `${displayName} (${diffStatusLabel(diffStatus)})` : displayName,
    symbol.kind,
  ];
  if (symbol.sourceLocation) parts.push(symbol.sourceLocation);
  const memberCount = symbol.memberCount ?? 0;
  const degreeText = `${symbol.outDegree} out / ${symbol.inDegree} in`;
  if (memberCount > 0) {
    parts.push(`${memberCount} ${memberCount === 1 ? 'member' : 'members'} · ${degreeText}`);
    if (expanded && collapseProtected) {
      parts.push('contains focused symbol');
    } else {
      parts.push(expanded ? 'double-click to collapse' : 'double-click to expand');
    }
  } else {
    parts.push(degreeText);
  }
  parts.push(focusMode ? 'click to inspect' : 'click to select · Ctrl+Click to add');
  return parts.join('\n');
}

/** Whether a pointer event landed on a visible disclosure caret. */
export function isCaretClick(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('.bb-caret-toggle') !== null;
}

/** Quiet `▸` / `▾` disclosure cue shared by expandable files and owner symbols. */
export function DisclosureCaret({
  visible,
  interactive = true,
}: {
  readonly visible: boolean;
  readonly interactive?: boolean;
}) {
  return (
    <span className={visible && interactive ? 'bb-caret bb-caret-toggle' : 'bb-caret'} aria-hidden="true">
      {visible ? (
        <svg viewBox="0 0 8 8" width={8} height={8} focusable="false">
          <path d="M2.25 1.5 L6.25 4 L2.25 6.5 Z" fill="currentColor" />
        </svg>
      ) : null}
    </span>
  );
}

/**
 * Child symbol rows for an expanded file.
 *
 * The marker sits in the same right-aligned slot as the file pin; selecting a
 * row switches the wire graph to symbol-level edges. The row is the wire anchor.
 * Owner symbols (e.g. classes with methods) collapse by default and double-click
 * to reveal their member rows indented beneath them, matching file pins.
 */
export function SymbolList({
  pin,
  symbols,
  expandedIds,
  hiddenSymbolCount,
  inline = false,
  selectedIds,
  activeId,
  connectedIds,
  muteInactive,
  communityDimmed = false,
  focusMode = false,
  focusSeedIds,
  inspectedSymbolId = null,
  protectedOwnerSymbolIds,
  searchHighlights = EMPTY_CANVAS_SEARCH_HIGHLIGHTS,
  peekOwnerSymbolIds,
  centerPulseSymbol = null,
  onPress,
  onToggle,
  onContextMenu,
  register,
}: SymbolListProps) {
  if (symbols.length === 0) return null;

  return (
    <div
      className={`bb-symbols${inline ? ' bb-symbols-inline' : ''}`}
      role="group"
      aria-label="File symbols"
    >
      {symbols.map((symbol) => {
        const selected = selectedIds.has(symbol.id);
        const isFocusSeed = focusMode && Boolean(focusSeedIds?.has(symbol.id));
        const isInspected = focusMode && inspectedSymbolId === symbol.id;
        const size = markerSize(symbol.normalizedSize);
        const tone = symbolTone(pin, symbol, communityDimmed);
        const diffStatus =
          symbol.diffStatus ?? (pin.diffStatus !== undefined ? 'unchanged' : undefined);
        const isSearchMatch = searchHighlights.matchedSymbolIds.has(symbol.id);
        const isSearchCurrent = searchHighlights.activeKey === symbolMatchId(symbol.id);
        const nestedMatchCount = searchHighlights.collapsedOwnerMatchCounts.get(symbol.id) ?? 0;
        const isSearchPeek = Boolean(peekOwnerSymbolIds?.has(symbol.id));
        const liftMuteForSearch = isSearchMatch || isSearchCurrent || nestedMatchCount > 0 || isSearchPeek;
        const muted =
          !focusMode && muteInactive && !selected && !connectedIds.has(symbol.id) && !liftMuteForSearch;
        const isMember = Boolean(symbol.parentId);
        const isExpandable = !isMember && (symbol.memberCount ?? 0) > 0;
        const isExpanded = isExpandable && expandedIds.has(symbol.id);
        const collapseProtected = focusMode && Boolean(protectedOwnerSymbolIds?.has(symbol.id));
        const canToggle = isExpandable && (!isExpanded || !collapseProtected);
        const labelRanges =
          isSearchMatch && searchHighlights.needle
            ? highlightRanges(symbol.label, searchHighlights.needle)
            : [];
        const className = [
          'bb-symbol',
          isMember ? 'bb-symbol-member' : '',
          !focusMode && selected ? 'bb-symbol-selected' : '',
          muted ? 'bb-symbol-muted' : '',
        ]
          .filter(Boolean)
          .join(' ');

        return (
          <button
            type="button"
            className={className}
            key={symbol.id}
            data-bb-symbol={symbol.id}
            data-bb-symbol-parent={symbol.parentId ?? undefined}
            data-bb-node-state={isExpandable ? (isExpanded ? 'expanded' : 'collapsed') : undefined}
            data-bb-diff={diffStatus}
            data-bb-active={!focusMode && symbol.id === activeId ? 'true' : undefined}
            data-bb-focus-seed={isFocusSeed ? 'true' : undefined}
            data-bb-inspected={isInspected ? 'true' : undefined}
            data-bb-search-match={isSearchMatch ? 'true' : undefined}
            data-bb-search-current={isSearchCurrent ? 'true' : undefined}
            data-bb-search-peek={isSearchPeek ? 'true' : undefined}
            data-bb-center-pulse={
              centerPulseSymbol?.id === symbol.id ? centerPulseSymbol.phase : undefined
            }
            aria-pressed={focusMode ? isFocusSeed || isInspected : selected}
            aria-expanded={isExpandable ? isExpanded : undefined}
            title={symbolTitle(symbol, diffStatus, isExpanded, focusMode, collapseProtected)}
            ref={(element) => {
              register(symbol.id, element);
            }}
            onClick={(event) => {
              if (canToggle && isCaretClick(event.target)) {
                onToggle(symbol.id);
                return;
              }
              onPress(symbol.id, event.ctrlKey || event.metaKey);
            }}
            onDoubleClick={
              canToggle
                ? (event) => {
                    if (isCaretClick(event.target)) return;
                    onToggle(symbol.id);
                  }
                : undefined
            }
            onContextMenu={(event) => {
              onContextMenu(symbol.id, event);
            }}
          >
            <span className="bb-row-bg" aria-hidden="true" />
            {!isMember ? <DisclosureCaret visible={isExpandable} interactive={canToggle} /> : null}
            <span className="bb-symbol-name">
              {labelRanges.length > 0 ? (
                <HighlightedText text={symbol.label} ranges={labelRanges} />
              ) : (
                symbol.label
              )}
            </span>
            {nestedMatchCount > 0 ? (
              <span
                className="bb-search-badge"
                title={`${nestedMatchCount} matching member ${
                  nestedMatchCount === 1 ? 'symbol' : 'symbols'
                } inside`}
              >
                {nestedMatchCount}
              </span>
            ) : null}
            <span className="bb-symbol-slot" data-bb-symbol-slot>
              <span
                className="bb-symbol-marker"
                style={{
                  width: size,
                  height: size,
                  borderColor: tone.color,
                  borderStyle: tone.dashed ? 'dashed' : 'solid',
                  backgroundColor: tone.filled
                    ? `${tone.color}${diffStatus !== undefined ? '33' : '22'}`
                    : 'transparent',
                  opacity: tone.dimmed
                    ? communityDimmed
                      ? 0.42
                      : 0.55
                    : diffStatus !== undefined
                      ? 1
                      : undefined,
                }}
                aria-hidden="true"
              />
            </span>
          </button>
        );
      })}
      {hiddenSymbolCount > 0 ? (
        <div className="bb-symbol-more">{hiddenSymbolCount} more symbols not shown</div>
      ) : null}
    </div>
  );
}
