import React from 'react';
import { filterCommitOptions, type CommitOption } from './diff-range.js';

export interface CommitComboboxProps {
  readonly id: string;
  readonly ariaLabel: string;
  readonly options: readonly CommitOption[];
  readonly selectedId: string | null;
  readonly disabled?: boolean;
  readonly disabledTitle?: string;
  readonly placeholder: string;
  readonly searchPlaceholder?: string;
  readonly emptyText?: string;
  readonly footerNote?: string | null;
  readonly onSelect: (option: CommitOption) => void;
}

function optionTooltip(option: CommitOption): string {
  if (option.isWorktree) return 'Working tree (uncommitted changes)';
  const headSuffix = option.isHead ? ' (HEAD)' : '';
  return option.shortSha
    ? `${option.shortSha} · ${option.label}${headSuffix}`
    : `${option.label}${headSuffix}`;
}

/**
 * Searchable single-select commit combobox styled for Breadboard's narrow
 * right sidebar. Renders a styled trigger button when closed and a full-width
 * searchable listbox popover when open.
 */
export function CommitCombobox({
  id,
  ariaLabel,
  options,
  selectedId,
  disabled = false,
  disabledTitle,
  placeholder,
  searchPlaceholder = 'Search commit title or SHA…',
  emptyText = 'No matching commits',
  footerNote = null,
  onSelect,
}: CommitComboboxProps) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [highlightedIndex, setHighlightedIndex] = React.useState(0);

  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);

  const selectedOption = React.useMemo(
    () =>
      selectedId === null ? null : (options.find((option) => option.id === selectedId) ?? null),
    [options, selectedId],
  );
  const filtered = React.useMemo(() => filterCommitOptions(options, query), [options, query]);

  const closeMenu = React.useCallback((restoreFocus = false) => {
    setOpen(false);
    setQuery('');
    if (restoreFocus) {
      triggerRef.current?.focus({ preventScroll: true });
    }
  }, []);

  const openMenu = React.useCallback(() => {
    if (disabled) return;
    setQuery('');
    const selectedIndex =
      selectedId === null ? -1 : options.findIndex((option) => option.id === selectedId);
    setHighlightedIndex(selectedIndex >= 0 ? selectedIndex : 0);
    setOpen(true);
  }, [disabled, options, selectedId]);

  React.useEffect(() => {
    if (disabled && open) {
      setOpen(false);
      setQuery('');
    }
  }, [disabled, open]);

  React.useEffect(() => {
    if (!open) return;
    setHighlightedIndex((previous) => {
      if (filtered.length === 0) return 0;
      return previous >= filtered.length ? 0 : previous;
    });
  }, [open, filtered.length]);

  React.useLayoutEffect(() => {
    if (!open) return;
    inputRef.current?.focus({ preventScroll: true });
  }, [open]);

  React.useLayoutEffect(() => {
    if (!open || filtered.length === 0) return;
    const list = listRef.current;
    if (!list) return;
    const activeEl = list.querySelector<HTMLElement>(
      `[data-bb-option-index="${highlightedIndex}"]`,
    );
    activeEl?.scrollIntoView?.({ block: 'nearest' });
  }, [open, highlightedIndex, filtered.length]);

  React.useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: PointerEvent) => {
      const container = containerRef.current;
      if (container && event.target instanceof Node && container.contains(event.target)) return;
      closeMenu(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    };
    const onWindowBlur = () => closeMenu(false);

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [open, closeMenu]);

  const handleSelect = React.useCallback(
    (option: CommitOption) => {
      onSelect(option);
      closeMenu(true);
    },
    [onSelect, closeMenu],
  );

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      openMenu();
    }
  };

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (filtered.length > 0) {
        setHighlightedIndex((previous) => (previous + 1) % filtered.length);
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (filtered.length > 0) {
        setHighlightedIndex((previous) => (previous - 1 + filtered.length) % filtered.length);
      }
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const target = filtered[highlightedIndex];
      if (target) handleSelect(target);
      return;
    }
    if (event.key === 'Tab') {
      closeMenu(false);
    }
  };

  const listboxId = `${id}-listbox`;
  const activeOption = filtered[highlightedIndex];
  const activeOptionId = open && activeOption ? `${id}-option-${highlightedIndex}` : undefined;
  const triggerTitle = disabled
    ? (disabledTitle ?? placeholder)
    : selectedOption
      ? optionTooltip(selectedOption)
      : placeholder;

  return (
    <div className="bb-combobox" ref={containerRef}>
      <button
        id={id}
        ref={triggerRef}
        type="button"
        role="combobox"
        className={`bb-combobox-trigger${open ? ' bb-combobox-open' : ''}`}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        title={triggerTitle}
        onClick={() => {
          if (open) closeMenu(false);
          else openMenu();
        }}
        onKeyDown={handleTriggerKeyDown}
      >
        {selectedOption ? (
          <>
            {selectedOption.isWorktree ? (
              <span className="bb-combobox-sha bb-combobox-sha-wt">WT</span>
            ) : selectedOption.shortSha ? (
              <span className="bb-combobox-sha">{selectedOption.shortSha}</span>
            ) : null}
            <span className="bb-combobox-subject">{selectedOption.label}</span>
            {selectedOption.isHead ? (
              <span className="bb-combobox-tag bb-combobox-tag-head">HEAD</span>
            ) : null}
          </>
        ) : (
          <span className="bb-combobox-placeholder">{placeholder}</span>
        )}
        <span className="bb-combobox-caret" aria-hidden="true">
          ▾
        </span>
      </button>

      {open ? (
        <div className="bb-combobox-popover">
          <div className="bb-combobox-searchwrap">
            <input
              ref={inputRef}
              type="text"
              className="bb-combobox-search"
              value={query}
              placeholder={searchPlaceholder}
              aria-label={`Filter ${ariaLabel}`}
              aria-controls={listboxId}
              aria-activedescendant={activeOptionId}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => {
                setQuery(event.target.value);
                setHighlightedIndex(0);
              }}
              onKeyDown={handleInputKeyDown}
            />
            {query ? (
              <button
                type="button"
                className="bb-combobox-clear"
                aria-label="Clear search"
                title="Clear search"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setQuery('');
                  setHighlightedIndex(0);
                  inputRef.current?.focus({ preventScroll: true });
                }}
              >
                ×
              </button>
            ) : null}
          </div>

          <div
            id={listboxId}
            ref={listRef}
            className="bb-combobox-list"
            role="listbox"
            aria-label={ariaLabel}
          >
            {filtered.length === 0 ? (
              <div className="bb-combobox-empty">{emptyText}</div>
            ) : (
              filtered.map((option, index) => {
                const isSelected = selectedId !== null && option.id === selectedId;
                const isHighlighted = index === highlightedIndex;
                return (
                  <button
                    key={option.id || '__worktree__'}
                    id={`${id}-option-${index}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-bb-option-index={index}
                    className={`bb-combobox-option${
                      isHighlighted ? ' bb-combobox-option-active' : ''
                    }${isSelected ? ' bb-combobox-option-selected' : ''}`}
                    title={optionTooltip(option)}
                    onMouseEnter={() => setHighlightedIndex(index)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => handleSelect(option)}
                  >
                    {option.isWorktree ? (
                      <span className="bb-combobox-sha bb-combobox-sha-wt">WT</span>
                    ) : option.shortSha ? (
                      <span className="bb-combobox-sha">{option.shortSha}</span>
                    ) : null}
                    <span className="bb-combobox-subject">{option.label}</span>
                    {option.isHead ? (
                      <span className="bb-combobox-tag bb-combobox-tag-head">HEAD</span>
                    ) : option.isWorktree ? (
                      <span className="bb-combobox-tag">uncommitted</span>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>

          {footerNote ? <div className="bb-combobox-footer">{footerNote}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
