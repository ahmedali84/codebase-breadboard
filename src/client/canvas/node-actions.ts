import type { BreadboardNodeState } from '../../shared/types.js';

export interface NodeActionAvailability {
  readonly expand: boolean;
  readonly collapse: boolean;
}

/**
 * Which Expand / Collapse affordances apply to one pin.
 *
 * A pin without symbols cannot reveal children, so Expand is unavailable;
 * Collapse only applies while the pin is expanded.
 */
export function nodeActionAvailability(
  symbolCount: number,
  nodeState: BreadboardNodeState,
): NodeActionAvailability {
  const hasSymbols = symbolCount > 0;
  return {
    expand: hasSymbols && nodeState !== 'expanded',
    collapse: nodeState === 'expanded',
  };
}
