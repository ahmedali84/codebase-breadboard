import React from 'react';
import type { BreadboardSymbol } from '../../shared/types.js';
import { markerSize } from './model.js';

export interface SymbolListProps {
  readonly symbols: readonly BreadboardSymbol[];
  readonly hiddenSymbolCount: number;
  readonly color: string;
  /** Render as an indented list under an expanded pin. */
  readonly inline?: boolean;
  readonly selectedIds: ReadonlySet<string>;
  readonly activeId: string | null;
  readonly connectedIds: ReadonlySet<string>;
  readonly muteInactive: boolean;
  readonly onPress: (id: string, additive: boolean) => void;
  readonly onContextMenu: (id: string, event: React.MouseEvent<HTMLButtonElement>) => void;
  readonly register: (id: string, element: HTMLButtonElement | null) => void;
}

function symbolTitle(symbol: BreadboardSymbol): string {
  const parts = [symbol.label, symbol.kind];
  if (symbol.sourceLocation) parts.push(symbol.sourceLocation);
  parts.push(`${symbol.outDegree} out / ${symbol.inDegree} in`);
  parts.push('click to select · Ctrl+Click to add');
  return parts.join('\n');
}

/**
 * Child symbol rows for an expanded file.
 *
 * The marker sits in the same right-aligned slot as the file pin; selecting a
 * row switches the wire graph to symbol-level edges. The row is the wire anchor.
 */
export function SymbolList({
  symbols,
  hiddenSymbolCount,
  color,
  inline = false,
  selectedIds,
  activeId,
  connectedIds,
  muteInactive,
  onPress,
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
        const size = markerSize(symbol.normalizedSize);
        const muted = muteInactive && !selected && !connectedIds.has(symbol.id);
        const className = [
          'bb-symbol',
          selected ? 'bb-symbol-selected' : '',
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
            data-bb-active={symbol.id === activeId ? 'true' : undefined}
            aria-pressed={selected}
            title={symbolTitle(symbol)}
            ref={(element) => {
              register(symbol.id, element);
            }}
            onClick={(event) => {
              onPress(symbol.id, event.ctrlKey || event.metaKey);
            }}
            onContextMenu={(event) => {
              onContextMenu(symbol.id, event);
            }}
          >
            <span className="bb-symbol-name">{symbol.label}</span>
            <span className="bb-symbol-slot" data-bb-symbol-slot>
              <span
                className="bb-symbol-marker"
                style={{
                  width: size,
                  height: size,
                  borderColor: color,
                  backgroundColor: `${color}22`,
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
