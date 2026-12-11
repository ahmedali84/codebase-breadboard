import type { BreadboardNodeState } from '@breadboard/core/shared';

export interface NodeActionAvailability {
  readonly expand: boolean;
  readonly collapse: boolean;
  readonly selectChildren: boolean;
}

/**
 * Which Expand / Collapse / Select children affordances apply to one node.
 *
 * A node without children cannot expand or select children; Collapse only
 * applies while the node is expanded, while Select children stays available
 * when collapsed and auto-expands before selecting direct children.
 */
export function nodeActionAvailability(
  symbolCount: number,
  nodeState: BreadboardNodeState,
): NodeActionAvailability {
  const hasSymbols = symbolCount > 0;
  return {
    expand: hasSymbols && nodeState !== 'expanded',
    collapse: nodeState === 'expanded',
    selectChildren: hasSymbols,
  };
}
