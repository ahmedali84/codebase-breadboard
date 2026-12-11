import React from 'react';
import { diffStatusLabel, pinTone, symbolTone } from './canvas/diff.js';
import {
  isProgrammaticEscapeBlur,
  symbolKindBadge,
  type SearchMatch,
  type SearchResultSet,
  type SearchScopeFilter,
  type TextRange,
} from './canvas/search.js';
import { HighlightedText } from './HighlightedText.js';

export interface SearchBarProps {
  readonly query: string;
  readonly filter: SearchScopeFilter;
  readonly results: SearchResultSet;
  readonly activeIndex: number;
  readonly dropdownOpen: boolean;
  readonly focusMode: boolean;
  readonly selectedPinIds: ReadonlySet<string>;
  readonly selectedSymbolIds: ReadonlySet<string>;
  readonly inspectedTarget: { readonly kind: 'file' | 'symbol'; readonly id: string } | null;
  readonly inputRef: React.RefObject<HTMLInputElement>;
  readonly onQueryChange: (query: string) => void;
  readonly onFilterChange: (filter: SearchScopeFilter) => void;
  readonly onStep: (delta: 1 | -1) => void;
  readonly onCommitToPill: () => void;
  readonly onReopenDropdown: () => void;
  readonly onRowClick: (match: SearchMatch, index: number, additive: boolean) => void;
  readonly onCommitSelection: (match: SearchMatch, additive: boolean) => void;
  readonly onExitFocusAndKeepSearch: () => void;
  readonly onClose: () => void;
  readonly onOverlayHeightChange?: (height: number) => void;
}

const FILTER_OPTIONS: readonly { readonly id: SearchScopeFilter; readonly label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'folder', label: 'Folders' },
  { id: 'file', label: 'Files' },
  { id: 'symbol', label: 'Symbols' },
];

function SearchIcon() {
  return (
    <svg viewBox="0 0 16 16" width={13} height={13} fill="none" aria-hidden="true" focusable="false">
      <circle cx="7" cy="7" r="4.75" stroke="currentColor" strokeWidth={1.35} />
      <path d="M10.5 10.5L14 14" stroke="currentColor" strokeWidth={1.35} strokeLinecap="round" />
    </svg>
  );
}

function FolderIcon({ isRail }: { readonly isRail: boolean }) {
  if (isRail) {
    // Vertical rail column glyph with subtle header bar
    return (
      <svg viewBox="0 0 16 16" width={13} height={13} fill="none" aria-hidden="true" focusable="false">
        <rect x="2.25" y="2.25" width="11.5" height="11.5" rx="2" stroke="currentColor" strokeWidth={1.25} />
        <path d="M2.5 5.75H13.5" stroke="currentColor" strokeWidth={1.15} />
        <path d="M5.25 8.5H10.75M5.25 11H9" stroke="currentColor" strokeWidth={1.15} strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" width={13} height={13} fill="none" aria-hidden="true" focusable="false">
      <path
        d="M2.25 4.25C2.25 3.42 2.92 2.75 3.75 2.75H6.15C6.55 2.75 6.93 2.91 7.21 3.19L8.1 4.08C8.29 4.27 8.55 4.38 8.81 4.38H12.25C13.08 4.38 13.75 5.05 13.75 5.88V11.75C13.75 12.58 13.08 13.25 12.25 13.25H3.75C2.92 13.25 2.25 12.58 2.25 11.75V4.25Z"
        stroke="currentColor"
        strokeWidth={1.25}
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PeekHintIcon() {
  return (
    <svg viewBox="0 0 12 12" width={10} height={10} fill="none" aria-hidden="true" focusable="false">
      <path
        d="M4.25 2.75L7.75 6L4.25 9.25"
        stroke="currentColor"
        strokeWidth={1.35}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function diffShortLetter(status: 'added' | 'modified' | 'deleted' | 'unchanged'): string | null {
  if (status === 'added') return 'A';
  if (status === 'modified') return 'M';
  if (status === 'deleted') return 'D';
  return null;
}

function sliceRanges(ranges: readonly TextRange[], offset: number, length: number): readonly TextRange[] {
  const endLimit = offset + length;
  const sliced: TextRange[] = [];
  for (const r of ranges) {
    if (r.end <= offset || r.start >= endLimit) continue;
    sliced.push({
      start: Math.max(0, r.start - offset),
      end: Math.min(length, r.end - offset),
    });
  }
  return sliced;
}

function formatCounter(activeIndex: number, results: SearchResultSet): string {
  if (!results.needle) return '';
  if (results.matches.length === 0) return '0/0';
  const current = activeIndex >= 0 && activeIndex < results.matches.length ? activeIndex + 1 : 1;
  return results.truncated
    ? `${current}/${results.matches.length}+`
    : `${current}/${results.matches.length}`;
}

function filterBadgeLabel(filter: SearchScopeFilter): string | null {
  if (filter === 'folder') return 'Dir';
  if (filter === 'file') return 'File';
  if (filter === 'symbol') return 'Sym';
  return null;
}

/**
 * Floating two-stage graph search overlay:
 * - Stage 1 (typing): input + kind filter chips + compact ranked result list
 * - Stage 2 (stepping): slim 1-line canvas pill (`query  3/12  ‹ ›  ×`)
 */
export function SearchBar({
  query,
  filter,
  results,
  activeIndex,
  dropdownOpen,
  focusMode,
  selectedPinIds,
  selectedSymbolIds,
  inspectedTarget,
  inputRef,
  onQueryChange,
  onFilterChange,
  onStep,
  onCommitToPill,
  onReopenDropdown,
  onRowClick,
  onCommitSelection,
  onExitFocusAndKeepSearch,
  onClose,
  onOverlayHeightChange,
}: SearchBarProps) {
  const cardRef = React.useRef<HTMLDivElement | null>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const pillNavInputRef = React.useRef<HTMLInputElement | null>(null);
  const lastPointerDownRef = React.useRef<number>(0);
  const handoffRef = React.useRef<boolean>(false);
  const blurTimerRef = React.useRef<number | null>(null);

  const hasMatches = results.matches.length > 0;
  const activeMatch =
    activeIndex >= 0 && activeIndex < results.matches.length
      ? results.matches[activeIndex]!
      : null;

  const clearBlurTimer = React.useCallback(() => {
    if (blurTimerRef.current !== null) {
      window.clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
  }, []);

  // Track pointer activity across the document so blur caused by a mouse click
  // is never mistaken for an extension (e.g. Vimium) swallowing `Escape` and
  // calling `.blur()` programmatically.
  React.useEffect(() => {
    const onPointerDown = () => {
      lastPointerDownRef.current = Date.now();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      clearBlurTimer();
    };
  }, [clearBlurTimer]);

  // Synchronously hand focus between Stage 1 query input and Stage 2 hidden
  // navigation input so keyboard focus stays in an editable element during
  // search (allowing `n`/`Shift+N`/`/` to pass through Vimium cleanly).
  React.useLayoutEffect(() => {
    clearBlurTimer();
    handoffRef.current = false;
    if (dropdownOpen) {
      const input = inputRef.current;
      if (input) {
        input.focus({ preventScroll: true });
        if (input.value.length > 0) input.select();
      }
    } else {
      pillNavInputRef.current?.focus({ preventScroll: true });
    }
  }, [dropdownOpen, inputRef, clearBlurTimer]);

  const closeWithHandoff = React.useCallback(() => {
    handoffRef.current = true;
    clearBlurTimer();
    onClose();
  }, [onClose, clearBlurTimer]);

  const commitToPillWithHandoff = React.useCallback(() => {
    handoffRef.current = true;
    clearBlurTimer();
    onCommitToPill();
  }, [onCommitToPill, clearBlurTimer]);

  const reopenWithHandoff = React.useCallback(() => {
    handoffRef.current = true;
    clearBlurTimer();
    onReopenDropdown();
  }, [onReopenDropdown, clearBlurTimer]);

  const handleEditableBlur = React.useCallback(
    (event: React.FocusEvent<HTMLInputElement>) => {
      if (handoffRef.current || event.relatedTarget !== null) return;
      clearBlurTimer();
      blurTimerRef.current = window.setTimeout(() => {
        blurTimerRef.current = null;
        const active = document.activeElement;
        const shouldClose = isProgrammaticEscapeBlur({
          hasRelatedTarget: false,
          windowFocused: typeof document.hasFocus === 'function' ? document.hasFocus() : true,
          activeIsBodyOrNull: active === null || active === document.body,
          msSincePointerDown: Date.now() - lastPointerDownRef.current,
          intentionalHandoff: handoffRef.current,
        });
        if (shouldClose) closeWithHandoff();
      }, 0);
    },
    [clearBlurTimer, closeWithHandoff],
  );

  // Report actual rendered overlay height so canvas panning never centers targets behind it.
  React.useLayoutEffect(() => {
    const node = cardRef.current;
    if (!node || !onOverlayHeightChange) return;
    const measure = () => onOverlayHeightChange(Math.ceil(node.offsetHeight) + 12);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [dropdownOpen, results.matches.length, results.outsideFocusCount, onOverlayHeightChange]);

  // Keep the highlighted dropdown item scrolled into view.
  React.useLayoutEffect(() => {
    if (!dropdownOpen || activeIndex < 0) return;
    const list = listRef.current;
    if (!list) return;
    const row = list.querySelector<HTMLElement>(`[data-bb-search-index="${activeIndex}"]`);
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [dropdownOpen, activeIndex, results.matches.length]);

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.select();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeWithHandoff();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (hasMatches) onStep(1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (hasMatches) onStep(-1);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!activeMatch) return;
      if (event.ctrlKey || event.metaKey) {
        onCommitSelection(activeMatch, true);
        return;
      }
      commitToPillWithHandoff();
    }
  };

  const handlePillNavKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      event.stopPropagation();
      reopenWithHandoff();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeWithHandoff();
      return;
    }
    if (!event.ctrlKey && !event.metaKey && !event.altKey) {
      if (event.key === '/') {
        event.preventDefault();
        event.stopPropagation();
        reopenWithHandoff();
        return;
      }
      if (event.key === 'n' && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        if (hasMatches) onStep(1);
        return;
      }
      if (event.key === 'N' || (event.key === 'n' && event.shiftKey)) {
        event.preventDefault();
        event.stopPropagation();
        if (hasMatches) onStep(-1);
        return;
      }
      // Keep the hidden navigation trap empty if any other printable key is pressed.
      if (event.key.length === 1) {
        event.preventDefault();
        return;
      }
    }
    if (event.key === 'Enter' && !event.altKey && activeMatch) {
      event.preventDefault();
      event.stopPropagation();
      onCommitSelection(activeMatch, event.ctrlKey || event.metaKey);
    }
  };

  const counter = formatCounter(activeIndex, results);
  const activeFilterTag = filterBadgeLabel(results.effectiveFilter);

  if (!dropdownOpen) {
    return (
      <div className="bb-search-overlay" role="search" aria-label="Graph search">
        <div className="bb-search-pill" ref={cardRef}>
          <input
            ref={pillNavInputRef}
            type="text"
            className="bb-sr-input"
            value=""
            onChange={() => {}}
            onKeyDown={handlePillNavKeyDown}
            onBlur={handleEditableBlur}
            inputMode="none"
            spellCheck={false}
            autoComplete="off"
            aria-label="Graph search navigation (n next, Shift+N previous, Enter select, / edit, Esc close)"
          />
          <button
            type="button"
            className="bb-search-pill-trigger"
            onClick={reopenWithHandoff}
            title="Edit search query (/) · n / Shift+N to step · Enter to select · Ctrl+Enter to add · Esc to close"
          >
            <span className="bb-search-slash" aria-hidden="true">/</span>
            {activeFilterTag ? <span className="bb-search-pill-kind">{activeFilterTag}</span> : null}
            <span className="bb-search-pill-query">
              {results.needle || query || 'Search…'}
            </span>
          </button>
          <span
            className={`bb-search-count${results.needle && !hasMatches ? ' bb-search-count-empty' : ''}`}
            title={
              results.truncated
                ? `Showing top ${results.matches.length} of ${results.totalMatches} matches`
                : `${results.totalMatches} ${results.totalMatches === 1 ? 'match' : 'matches'}`
            }
          >
            {counter}
          </span>
          <div className="bb-search-nav">
            <button
              type="button"
              className="bb-iconbtn bb-search-stepbtn"
              disabled={!hasMatches}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onStep(-1);
                pillNavInputRef.current?.focus({ preventScroll: true });
              }}
              title="Previous match (Shift+N)"
              aria-label="Previous match"
            >
              ‹
            </button>
            <button
              type="button"
              className="bb-iconbtn bb-search-stepbtn"
              disabled={!hasMatches}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onStep(1);
                pillNavInputRef.current?.focus({ preventScroll: true });
              }}
              title="Next match (n)"
              aria-label="Next match"
            >
              ›
            </button>
          </div>
          {focusMode && results.outsideFocusCount > 0 ? (
            <button
              type="button"
              className="bb-search-outside-pill"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onExitFocusAndKeepSearch();
                pillNavInputRef.current?.focus({ preventScroll: true });
              }}
              title={`Exit Focus mode to include ${results.outsideFocusCount} more ${
                results.outsideFocusCount === 1 ? 'match' : 'matches'
              } outside the focused slice`}
            >
              +{results.outsideFocusCount}
            </button>
          ) : null}
          <button
            type="button"
            className="bb-iconbtn bb-search-closebtn"
            onClick={closeWithHandoff}
            title="Close search (Esc)"
            aria-label="Close search"
          >
            ×
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="bb-search-overlay" role="search" aria-label="Graph search">
      <div className="bb-search-card" ref={cardRef}>
        <div className="bb-search-input-row">
          <span className="bb-search-icon" aria-hidden="true">
            <SearchIcon />
          </span>
          <input
            ref={inputRef}
            type="text"
            className="bb-search-input"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={handleInputKeyDown}
            onBlur={handleEditableBlur}
            placeholder={
              focusMode
                ? 'Search focused slice… (@ for symbols)'
                : 'Search folders, files, symbols… (@ for symbols)'
            }
            aria-label="Search graph folders, files, and symbols"
            aria-autocomplete="list"
            aria-controls="bb-search-results"
            aria-activedescendant={
              activeIndex >= 0 && hasMatches ? `bb-search-opt-${activeIndex}` : undefined
            }
            spellCheck={false}
            autoComplete="off"
          />
          {counter ? (
            <span
              className={`bb-search-count${!hasMatches ? ' bb-search-count-empty' : ''}`}
              title={
                results.truncated
                  ? `Showing top ${results.matches.length} of ${results.totalMatches} matches`
                  : undefined
              }
            >
              {counter}
            </span>
          ) : null}
          <div className="bb-search-nav">
            <button
              type="button"
              className="bb-iconbtn bb-search-stepbtn"
              disabled={!hasMatches}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onStep(-1)}
              title="Previous match (↑ or Shift+N)"
              aria-label="Previous match"
            >
              ‹
            </button>
            <button
              type="button"
              className="bb-iconbtn bb-search-stepbtn"
              disabled={!hasMatches}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onStep(1)}
              title="Next match (↓ or n)"
              aria-label="Next match"
            >
              ›
            </button>
          </div>
          <button
            type="button"
            className="bb-iconbtn bb-search-closebtn"
            onClick={closeWithHandoff}
            title="Close search (Esc)"
            aria-label="Close search"
          >
            ×
          </button>
        </div>

        <div className="bb-search-filters" role="group" aria-label="Filter search results by kind">
          {FILTER_OPTIONS.map((option) => {
            const isEffectiveActive = results.effectiveFilter === option.id;
            const count = results.needle ? results.counts[option.id] : null;
            return (
              <button
                key={option.id}
                type="button"
                className={`bb-search-chip${isEffectiveActive ? ' bb-search-chip-active' : ''}`}
                aria-pressed={isEffectiveActive}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onFilterChange(option.id)}
              >
                <span>{option.label}</span>
                {count !== null ? <span className="bb-search-chip-count">{count}</span> : null}
              </button>
            );
          })}
          {focusMode ? (
            <span className="bb-search-focus-tag" title="Search is scoped to the active Focus slice">
              In Focus
            </span>
          ) : null}
        </div>

        {focusMode && results.needle && results.outsideFocusCount > 0 ? (
          <div className="bb-search-outside-bar">
            <span>
              {results.outsideFocusCount} more{' '}
              {results.outsideFocusCount === 1 ? 'match' : 'matches'} outside Focus
            </span>
            <button
              type="button"
              className="bb-search-outside-btn"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onExitFocusAndKeepSearch();
                inputRef.current?.focus({ preventScroll: true });
              }}
            >
              Exit Focus &amp; show all
            </button>
          </div>
        ) : null}

        {!results.needle ? (
          <div className="bb-search-empty-hint">
            <span>
              Type to search · <code>@</code> symbols · <code>Enter</code> step (<code>n</code>/<code>N</code>) ·{' '}
              <code>Ctrl+Click</code> multi-select
            </span>
          </div>
        ) : !hasMatches ? (
          <div className="bb-search-empty">
            No matching {results.effectiveFilter === 'all' ? 'nodes' : `${results.effectiveFilter}s`}
            {focusMode ? ' in Focus slice' : ''}.
          </div>
        ) : (
          <>
            <div
              id="bb-search-results"
              ref={listRef}
              className="bb-search-list"
              role="listbox"
              aria-label="Graph search results"
            >
              {results.matches.map((match, index) => {
                const isActive = index === activeIndex;
                const isSelected =
                  match.kind === 'file'
                    ? focusMode
                      ? inspectedTarget?.kind === 'file' && inspectedTarget.id === match.pinId
                      : selectedPinIds.has(match.pinId)
                    : match.kind === 'symbol'
                      ? focusMode
                        ? inspectedTarget?.kind === 'symbol' && inspectedTarget.id === match.symbolId
                        : selectedSymbolIds.has(match.symbolId)
                      : false;

                return (
                  <SearchResultRow
                    key={match.id}
                    match={match}
                    index={index}
                    active={isActive}
                    selected={isSelected}
                    focusMode={focusMode}
                    onClick={onRowClick}
                  />
                );
              })}
              {results.truncated ? (
                <div className="bb-search-truncated">
                  Showing top {results.matches.length} of {results.totalMatches} matches — refine query to narrow
                </div>
              ) : null}
            </div>
            <div className="bb-search-footer">
              <span>↑↓ peek</span>
              <span>·</span>
              <span>Click / Enter jump</span>
              <span>·</span>
              <span>{focusMode ? 'Ctrl+Click inspect' : 'Ctrl+Click add selection'}</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

interface SearchResultRowProps {
  readonly match: SearchMatch;
  readonly index: number;
  readonly active: boolean;
  readonly selected: boolean;
  readonly focusMode: boolean;
  readonly onClick: (match: SearchMatch, index: number, additive: boolean) => void;
}

const SearchResultRow = React.memo(function SearchResultRow({
  match,
  index,
  active,
  selected,
  focusMode,
  onClick,
}: SearchResultRowProps) {
  let glyph: React.ReactNode;
  let primary: React.ReactNode;
  let secondary: React.ReactNode = null;
  let diffStatus: 'added' | 'modified' | 'deleted' | 'unchanged' | undefined;
  let tooltip: string;

  if (match.kind === 'folder') {
    const isRail = match.folderRole === 'rail';
    glyph = (
      <span className="bb-search-glyph bb-search-glyph-folder" aria-hidden="true">
        <FolderIcon isRail={isRail} />
      </span>
    );
    primary = (
      <span className="bb-search-primary bb-search-primary-folder">
        <HighlightedText text={match.fullPath} ranges={match.labelRanges} />
        <span className="bb-search-folder-slash">/</span>
      </span>
    );
    secondary = (
      <span className="bb-search-secondary">
        {isRail ? 'rail' : 'dir'} · {match.fileCount} {match.fileCount === 1 ? 'file' : 'files'}
      </span>
    );
    tooltip = `${match.fullPath}/ (${isRail ? 'rail' : 'subfolder'} · ${match.fileCount} files)${
      match.hidden ? '\nCurrently hidden/folded — jumps will peek' : ''
    }`;
  } else if (match.kind === 'file') {
    const tone = pinTone(match.pin);
    diffStatus = match.pin.diffStatus;
    glyph = (
      <span className="bb-search-glyph bb-search-glyph-file" aria-hidden="true">
        <span
          className="bb-search-pin-dot"
          style={{
            borderColor: tone.color,
            borderStyle: tone.dashed ? 'dashed' : 'solid',
            backgroundColor: tone.filled ? `${tone.color}33` : 'transparent',
            opacity: tone.dimmed ? 0.55 : undefined,
          }}
        />
      </span>
    );
    primary = (
      <span
        className={`bb-search-primary${
          match.pin.diffStatus === 'deleted' ? ' bb-search-deleted' : ''
        }`}
      >
        <HighlightedText text={match.label} ranges={match.labelRanges} />
      </span>
    );
    secondary = (
      <span className="bb-search-secondary">
        <HighlightedText text={match.parentPath} ranges={match.parentPathRanges} />
      </span>
    );
    tooltip = `${match.pin.filePath}${
      diffStatus ? ` (${diffStatusLabel(diffStatus)})` : ''
    }${match.hidden ? '\nCurrently hidden/folded — jumps will peek' : ''}`;
  } else {
    const tone = symbolTone(match.pin, match.symbol);
    diffStatus =
      match.symbol.diffStatus ?? (match.pin.diffStatus !== undefined ? 'unchanged' : undefined);
    const badge = symbolKindBadge(match.symbol.kind);
    glyph = (
      <span className="bb-search-glyph bb-search-glyph-symbol" aria-hidden="true">
        <span
          className="bb-search-kind-chip"
          style={{ borderColor: `${tone.color}66` }}
          title={match.symbol.kind}
        >
          {badge}
        </span>
      </span>
    );

    const ownerPrefix = match.symbol.parentLabel ? `${match.symbol.parentLabel}.` : '';
    if (ownerPrefix) {
      const ownerRanges = sliceRanges(match.labelRanges, 0, ownerPrefix.length);
      const memberRanges = sliceRanges(
        match.labelRanges,
        ownerPrefix.length,
        match.symbol.label.length,
      );
      primary = (
        <span className="bb-search-primary">
          <span className="bb-search-symbol-owner">
            <HighlightedText text={ownerPrefix} ranges={ownerRanges} />
          </span>
          <HighlightedText text={match.symbol.label} ranges={memberRanges} />
        </span>
      );
    } else {
      primary = (
        <span className="bb-search-primary">
          <HighlightedText text={match.symbol.label} ranges={match.labelRanges} />
        </span>
      );
    }

    secondary = (
      <span className="bb-search-secondary">
        <HighlightedText text={match.parentFileName} ranges={match.parentFileRanges} />
      </span>
    );
    tooltip = `${match.qualifiedName} (${match.symbol.kind}) in ${match.pin.filePath}${
      match.hidden ? '\nCurrently collapsed/hidden — jumps will peek' : ''
    }`;
  }

  const diffLetter = diffStatus ? diffShortLetter(diffStatus) : null;

  return (
    <button
      id={`bb-search-opt-${index}`}
      type="button"
      role="option"
      aria-selected={active}
      data-bb-search-index={index}
      data-bb-search-kind={match.kind}
      className={`bb-search-row${active ? ' bb-search-row-active' : ''}`}
      title={tooltip}
      onMouseDown={(event) => {
        // Keep focus on input when Ctrl+Clicking so user can add multiple selections rapidly.
        if (event.ctrlKey || event.metaKey) event.preventDefault();
      }}
      onClick={(event) => onClick(match, index, event.ctrlKey || event.metaKey)}
    >
      {glyph}
      <span className="bb-search-row-main">
        {primary}
        {secondary}
      </span>
      <span className="bb-search-row-meta">
        {selected ? (
          <span
            className="bb-search-sel-dot"
            title={focusMode ? 'Currently inspected' : 'Currently selected'}
            aria-label={focusMode ? 'Inspected' : 'Selected'}
          />
        ) : null}
        {diffLetter && diffStatus ? (
          <span
            className={`bb-search-diff-tag bb-diffstat-${diffStatus}`}
            title={diffStatusLabel(diffStatus)}
          >
            {diffLetter}
          </span>
        ) : null}
        {match.hidden ? (
          <span
            className="bb-search-peek-hint"
            title="Inside collapsed/hidden container — will peek on jump"
            aria-label="Collapsed"
          >
            <PeekHintIcon />
          </span>
        ) : null}
      </span>
    </button>
  );
});
