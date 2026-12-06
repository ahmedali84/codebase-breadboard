/**
 * Deterministic Louvain modularity clustering for Breadboard file graphs.
 *
 * CBM computes call-graph clusters on demand inside `get_architecture` rather
 * than persisting per-node community ids in SQLite. Running Louvain locally in
 * TypeScript keeps pin community colors deterministic across refreshes and lets
 * future Graph Recipes control resolution and re-cluster filtered subgraphs.
 */

export interface LouvainWeightedEdge {
  readonly source: string;
  readonly target: string;
  readonly weight: number;
}

interface WeightedNeighbor {
  readonly to: number;
  readonly weight: number;
}

interface LouvainGraph {
  readonly nodeCount: number;
  readonly adj: WeightedNeighbor[][];
  readonly selfLoop: Float64Array;
  readonly degree: Float64Array;
  readonly totalWeight2: number; // 2m
}

function buildGraph(nodeCount: number, edges: ReadonlyArray<{ a: number; b: number; w: number }>): LouvainGraph {
  const mapAdj: Map<number, number>[] = Array.from({ length: nodeCount }, () => new Map<number, number>());
  const selfLoop = new Float64Array(nodeCount);
  const degree = new Float64Array(nodeCount);
  let totalWeight2 = 0;

  for (const { a, b, w } of edges) {
    if (!Number.isFinite(w) || w <= 0) continue;
    if (a === b) {
      selfLoop[a] = (selfLoop[a] ?? 0) + w;
      degree[a] = (degree[a] ?? 0) + 2 * w;
      totalWeight2 += 2 * w;
      continue;
    }
    const ma = mapAdj[a]!;
    const mb = mapAdj[b]!;
    ma.set(b, (ma.get(b) ?? 0) + w);
    mb.set(a, (mb.get(a) ?? 0) + w);
    degree[a] = (degree[a] ?? 0) + w;
    degree[b] = (degree[b] ?? 0) + w;
    totalWeight2 += 2 * w;
  }

  const adj: WeightedNeighbor[][] = mapAdj.map((m) =>
    [...m.entries()]
      .sort(([x], [y]) => x - y)
      .map(([to, weight]) => ({ to, weight })),
  );

  return { nodeCount, adj, selfLoop, degree, totalWeight2 };
}

function oneLevelMove(graph: LouvainGraph, resolution: number): { community: Int32Array; improved: boolean } {
  const n = graph.nodeCount;
  const community = new Int32Array(n);
  const commTotalDegree = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    community[i] = i;
    commTotalDegree[i] = graph.degree[i]!;
  }

  const m2 = graph.totalWeight2;
  if (m2 <= 0) return { community, improved: false };

  let anyImproved = false;
  const maxPasses = 32;
  const neighWeights = new Map<number, number>();

  for (let pass = 0; pass < maxPasses; pass += 1) {
    let moved = false;

    for (let u = 0; u < n; u += 1) {
      const neighbors = graph.adj[u]!;
      if (neighbors.length === 0) continue;

      const curComm = community[u]!;
      const ku = graph.degree[u]!;
      commTotalDegree[curComm] = commTotalDegree[curComm]! - ku;

      neighWeights.clear();
      for (const { to, weight } of neighbors) {
        const c = community[to]!;
        neighWeights.set(c, (neighWeights.get(c) ?? 0) + weight);
      }

      const wCur = neighWeights.get(curComm) ?? 0;
      const removeLoss = wCur - (resolution * commTotalDegree[curComm]! * ku) / m2;

      let bestComm = curComm;
      let bestGain = 0;

      // Deterministic tie-breaking: iterate candidate communities in ascending id order.
      const candidates = [...neighWeights.entries()].sort(([a], [b]) => a - b);
      for (const [candComm, wCand] of candidates) {
        if (candComm === curComm) continue;
        const addGain = wCand - (resolution * commTotalDegree[candComm]! * ku) / m2;
        const delta = addGain - removeLoss;
        if (delta > bestGain + 1e-12) {
          bestGain = delta;
          bestComm = candComm;
        }
      }

      community[u] = bestComm;
      commTotalDegree[bestComm] = commTotalDegree[bestComm]! + ku;
      if (bestComm !== curComm) {
        moved = true;
        anyImproved = true;
      }
    }

    if (!moved) break;
  }

  return { community, improved: anyImproved };
}

function renumber(community: Int32Array): { compact: Int32Array; count: number } {
  const map = new Map<number, number>();
  const compact = new Int32Array(community.length);
  let next = 0;
  for (let i = 0; i < community.length; i += 1) {
    const c = community[i]!;
    let mapped = map.get(c);
    if (mapped === undefined) {
      mapped = next;
      next += 1;
      map.set(c, mapped);
    }
    compact[i] = mapped;
  }
  return { compact, count: next };
}

function aggregateGraph(graph: LouvainGraph, compact: Int32Array, commCount: number): LouvainGraph {
  const edges: Array<{ a: number; b: number; w: number }> = [];
  for (let u = 0; u < graph.nodeCount; u += 1) {
    const cu = compact[u]!;
    const selfW = graph.selfLoop[u]!;
    if (selfW > 0) edges.push({ a: cu, b: cu, w: selfW });
    for (const { to, weight } of graph.adj[u]!) {
      if (to < u) continue;
      const cv = compact[to]!;
      edges.push({ a: cu, b: cv, w: weight });
    }
  }
  return buildGraph(commCount, edges);
}

/**
 * Assign deterministic community ids (`0..k-1`) to connected nodes.
 *
 * Isolated nodes (zero incident edges) receive `null` so orphan pins stay
 * visually distinct in the unclustered slate tone. Community ids are ordered
 * deterministically by descending member count, then lexicographically by the
 * smallest member id, so palette colors stay stable across refreshes.
 */
export function detectCommunities(
  nodeIds: readonly string[],
  edges: readonly LouvainWeightedEdge[],
  resolution = 1.0,
): Map<string, number | null> {
  const sortedIds = [...new Set(nodeIds)].sort((a, b) => a.localeCompare(b));
  const result = new Map<string, number | null>();
  for (const id of sortedIds) result.set(id, null);

  if (sortedIds.length === 0 || edges.length === 0) return result;

  const indexOf = new Map<string, number>();
  sortedIds.forEach((id, idx) => indexOf.set(id, idx));

  const numericEdges: Array<{ a: number; b: number; w: number }> = [];
  const hasIncident = new Uint8Array(sortedIds.length);
  for (const edge of edges) {
    if (edge.source === edge.target) continue;
    const a = indexOf.get(edge.source);
    const b = indexOf.get(edge.target);
    if (a === undefined || b === undefined) continue;
    const w = Number.isFinite(edge.weight) && edge.weight > 0 ? edge.weight : 1;
    numericEdges.push({ a, b, w });
    hasIncident[a] = 1;
    hasIncident[b] = 1;
  }

  if (numericEdges.length === 0) return result;

  const effectiveResolution = Number.isFinite(resolution) && resolution > 0 ? resolution : 1.0;
  let currentGraph = buildGraph(sortedIds.length, numericEdges);
  const assignment = new Int32Array(sortedIds.length);
  for (let i = 0; i < sortedIds.length; i += 1) assignment[i] = i;

  const maxLevels = 16;
  for (let level = 0; level < maxLevels; level += 1) {
    const { community, improved } = oneLevelMove(currentGraph, effectiveResolution);
    if (!improved) break;

    const { compact, count } = renumber(community);
    for (let i = 0; i < assignment.length; i += 1) {
      assignment[i] = compact[assignment[i]!]!;
    }
    if (count === currentGraph.nodeCount) break;
    currentGraph = aggregateGraph(currentGraph, compact, count);
  }

  // Group connected nodes by final community and sort communities deterministically.
  const groups = new Map<number, string[]>();
  for (let i = 0; i < sortedIds.length; i += 1) {
    if (!hasIncident[i]) continue;
    const cid = assignment[i]!;
    let list = groups.get(cid);
    if (!list) {
      list = [];
      groups.set(cid, list);
    }
    list.push(sortedIds[i]!);
  }

  const orderedGroups = [...groups.values()].sort(
    (a, b) => b.length - a.length || a[0]!.localeCompare(b[0]!),
  );

  orderedGroups.forEach((members, stableId) => {
    for (const member of members) {
      result.set(member, stableId);
    }
  });

  return result;
}
