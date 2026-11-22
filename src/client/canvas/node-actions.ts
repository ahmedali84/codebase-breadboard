import type { BreadboardNodeState } from '../../shared/types.js';

export interface NodeActionAvailability {
  readonly zoom: boolean;
  readonly collapse: boolean;
}

/**
 * Which Zoom / Collapse affordances apply to one pin.
 *
 * A pin without symbols cannot reveal children, so Zoom is unavailable; Collapse
 * only applies while the pin is zoomed.
 */
export function nodeActionAvailability(
  symbolCount: number,
  nodeState: BreadboardNodeState,
): NodeActionAvailability {
  const hasSymbols = symbolCount > 0;
  return {
    zoom: hasSymbols && nodeState !== 'zoomed',
    collapse: nodeState === 'zoomed',
  };
}
