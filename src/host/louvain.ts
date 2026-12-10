/**
 * Backwards-compatible host entrypoint for Breadboard's deterministic Leiden
 * community detector (lives in `src/shared/leiden.ts` so both Host projection
 * and Client interactive resolution lenses execute the exact same algorithm).
 */
export {
  detectCommunities,
  type LouvainWeightedEdge,
  type WeightedGraphEdge,
} from '../shared/leiden.js';
