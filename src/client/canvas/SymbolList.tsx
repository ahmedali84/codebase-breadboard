import React from 'react';
import type { BreadboardSymbol } from '../../shared/types.js';

export interface SymbolListProps {
  readonly symbols: readonly BreadboardSymbol[];
  readonly hiddenSymbolCount: number;
  readonly color: string;
  /** Render as an indented list under an expanded pin. */
  readonly inline?: boolean;
}

function symbolTitle(symbol: BreadboardSymbol): string {
  const parts = [symbol.label, symbol.kind];
  if (symbol.sourceLocation) parts.push(symbol.sourceLocation);
  parts.push(`${symbol.outDegree} out / ${symbol.inDegree} in`);
  return parts.join('\n');
}

/**
 * Child symbol rows for an expanded file.
 *
 * The marker sits in the same right-aligned slot as the file pin so expanded
 * children continue the rail's pin direction. Symbols are display-only in this
 * phase: projected edges are file-level, so making a symbol selectable would
 * promise wiring that does not exist.
 */
export function SymbolList({ symbols, hiddenSymbolCount, color, inline = false }: SymbolListProps) {
  if (symbols.length === 0) return null;

  return (
    <div className={`bb-symbols${inline ? ' bb-symbols-inline' : ''}`} role="list">
      {symbols.map((symbol) => (
        <div className="bb-symbol" role="listitem" key={symbol.id} title={symbolTitle(symbol)}>
          <span className="bb-symbol-name">{symbol.label}</span>
          <span className="bb-symbol-slot">
            <span
              className="bb-symbol-marker"
              style={{ borderColor: color, backgroundColor: `${color}22` }}
              aria-hidden="true"
            />
          </span>
        </div>
      ))}
      {hiddenSymbolCount > 0 ? (
        <div className="bb-symbol-more">{hiddenSymbolCount} more symbols not shown</div>
      ) : null}
    </div>
  );
}
