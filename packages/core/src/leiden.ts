/**
 * Deterministic Leiden modularity clustering for Breadboard file graphs.
 *
 * Implements the three-phase Leiden algorithm (fast local moving, connected
 * refinement, and graph aggregation) over weighted undirected graphs with a
 * configurable modularity resolution parameter (`gamma`).
 *
 * Compared to classic Louvain, the refinement phase guarantees that every
 * detected community is internally connected even when a bridge node migrates
 * to a different community. All tie-breaking is deterministic (ascending node
 * and community order, no RNG), so pin colors remain stable across refreshes.
 */

export interface WeightedGraphEdge {
  readonly source: string;
  readonly target: string;
  readonly weight: number;
}

/** Backwards-compatible alias kept for callers importing from `louvain.ts`. */
export type LouvainWeightedEdge = WeightedGraphEdge;

interface WeightedNeighbor {
  readonly to: number;
  readonly weight: number;
}

interface UndirectedGraph {
  readonly nodeCount: number;
  readonly adj: WeightedNeighbor[][];
  readonly selfLoop: Float64Array;
  readonly degree: Float64Array;
  readonly totalWeight2: number; // 2m
}

const EPS = 1e-12;

function buildGraph(
  nodeCount: number,
  edges: ReadonlyArray<{ a: number; b: number; w: number }>,
): UndirectedGraph {
  const mapAdj: Map<number, number>[] = Array.from(
    { length: nodeCount },
    () => new Map<number, number>(),
  );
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

/**
 * Phase 1 (Leiden fast local moving): greedily move queued nodes to maximize
 * modularity gain, including allowing poorly attached nodes to split into an
 * empty community when staying reduces modularity.
 */
function fastLocalMove(
  graph: UndirectedGraph,
  initialPartition: Int32Array,
  resolution: number,
): { community: Int32Array; improved: boolean } {
  const n = graph.nodeCount;
  const community = new Int32Array(initialPartition);
  const commTotalDegree = new Float64Array(n);
  const commMemberCount = new Int32Array(n);

  for (let i = 0; i < n; i += 1) {
    const c = community[i]!;
    commTotalDegree[c] = (commTotalDegree[c] ?? 0) + graph.degree[i]!;
    commMemberCount[c] = (commMemberCount[c] ?? 0) + 1;
  }

  const m2 = graph.totalWeight2;
  if (m2 <= 0) return { community, improved: false };

  // Track unused community slots so splits into empty communities stay O(1).
  const emptyComms: number[] = [];
  for (let c = n - 1; c >= 0; c -= 1) {
    if (commMemberCount[c] === 0) emptyComms.push(c);
  }

  const queue: number[] = [];
  const inQueue = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (graph.adj[i]!.length > 0) {
      queue.push(i);
      inQueue[i] = 1;
    }
  }

  let head = 0;
  let improved = false;
  const maxSteps = Math.max(1024, n * 64);
  let steps = 0;
  const neighWeights = new Map<number, number>();

  while (head < queue.length && steps < maxSteps) {
    const u = queue[head]!;
    head += 1;
    inQueue[u] = 0;
    steps += 1;

    const neighbors = graph.adj[u]!;
    if (neighbors.length === 0) continue;

    const curComm = community[u]!;
    const ku = graph.degree[u]!;
    commTotalDegree[curComm] = commTotalDegree[curComm]! - ku;
    commMemberCount[curComm] = commMemberCount[curComm]! - 1;
    const wasAlone = commMemberCount[curComm] === 0;

    neighWeights.clear();
    for (const { to, weight } of neighbors) {
      const c = community[to]!;
      neighWeights.set(c, (neighWeights.get(c) ?? 0) + weight);
    }

    const wCur = neighWeights.get(curComm) ?? 0;
    const removeLoss = wCur - (resolution * commTotalDegree[curComm]! * ku) / m2;

    let bestComm = curComm;
    let bestGain = 0;
    let moveToEmpty = false;

    // Deterministic tie-breaking: inspect candidate neighbor communities in ascending id order.
    const candidates = [...neighWeights.entries()].sort(([a], [b]) => a - b);
    for (const [candComm, wCand] of candidates) {
      if (candComm === curComm) continue;
      const addGain = wCand - (resolution * commTotalDegree[candComm]! * ku) / m2;
      const delta = addGain - removeLoss;
      if (delta > bestGain + EPS) {
        bestGain = delta;
        bestComm = candComm;
        moveToEmpty = false;
      }
    }

    // Also allow splitting into an empty community when staying hurts modularity
    // (e.g. when u has 0 edges to the remainder of curComm after a bridge moved).
    if (!wasAlone && emptyComms.length > 0) {
      const splitDelta = -removeLoss;
      if (splitDelta > bestGain + EPS) {
        bestGain = splitDelta;
        moveToEmpty = true;
      }
    }

    if (moveToEmpty) {
      bestComm = emptyComms.pop()!;
    } else if (wasAlone && bestComm !== curComm) {
      emptyComms.push(curComm);
    }

    community[u] = bestComm;
    commTotalDegree[bestComm] = commTotalDegree[bestComm]! + ku;
    commMemberCount[bestComm] = commMemberCount[bestComm]! + 1;

    if (bestComm !== curComm) {
      improved = true;
      for (const { to } of neighbors) {
        if (community[to] !== bestComm && !inQueue[to]) {
          queue.push(to);
          inQueue[to] = 1;
        }
      }
    }
  }

  return { community, improved };
}

/**
 * Phase 2 (Leiden refinement): refine each coarse community from singletons by
 * only merging nodes along existing intra-community edges into well-connected
 * sub-communities. By induction, every refined sub-community is strictly
 * internally connected.
 */
function refinePartition(
  graph: UndirectedGraph,
  coarse: Int32Array,
  coarseCount: number,
  resolution: number,
): Int32Array {
  const n = graph.nodeCount;
  const refined = new Int32Array(n);
  const subDeg = new Float64Array(n);
  const subSize = new Int32Array(n);
  const subExtWeight = new Float64Array(n);
  const nodeInternalWeight = new Float64Array(n);

  const coarseMembers: number[][] = Array.from({ length: coarseCount }, () => []);
  for (let u = 0; u < n; u += 1) {
    refined[u] = u;
    subDeg[u] = graph.degree[u]!;
    subSize[u] = 1;
    coarseMembers[coarse[u]!]!.push(u);
  }

  const m2 = graph.totalWeight2;
  if (m2 <= 0) return refined;

  const subWeights = new Map<number, number>();

  for (let cid = 0; cid < coarseCount; cid += 1) {
    const members = coarseMembers[cid]!;
    if (members.length <= 1) continue;

    let commTotalDeg = 0;
    for (const u of members) {
      commTotalDeg += graph.degree[u]!;
      let internal = 0;
      for (const { to, weight } of graph.adj[u]!) {
        if (coarse[to] === cid) internal += weight;
      }
      nodeInternalWeight[u] = internal;
      subExtWeight[u] = internal;
    }

    for (const u of members) {
      // Only consider nodes still in their singleton refined sub-community.
      if (subSize[refined[u]!] !== 1) continue;

      const ku = graph.degree[u]!;
      const uInternal = nodeInternalWeight[u]!;
      const uMinWellConnected = (resolution * ku * (commTotalDeg - ku)) / m2;
      if (uInternal + EPS < uMinWellConnected) continue;

      subWeights.clear();
      for (const { to, weight } of graph.adj[u]!) {
        if (coarse[to] !== cid) continue;
        const targetSub = refined[to]!;
        if (targetSub === u) continue;
        subWeights.set(targetSub, (subWeights.get(targetSub) ?? 0) + weight);
      }

      let bestSub = -1;
      let bestGain = 0;

      const candidates = [...subWeights.entries()].sort(([a], [b]) => a - b);
      for (const [candSub, wToSub] of candidates) {
        const candDeg = subDeg[candSub]!;
        const candMinWellConnected = (resolution * candDeg * (commTotalDeg - candDeg)) / m2;
        if (subExtWeight[candSub]! + EPS < candMinWellConnected) continue;

        const delta = wToSub - (resolution * candDeg * ku) / m2;
        if (delta > bestGain + EPS) {
          bestGain = delta;
          bestSub = candSub;
        }
      }

      if (bestSub !== -1) {
        const wToBest = subWeights.get(bestSub) ?? 0;
        refined[u] = bestSub;
        subSize[u] = 0;
        subSize[bestSub] = subSize[bestSub]! + 1;
        subDeg[bestSub] = subDeg[bestSub]! + ku;
        subExtWeight[bestSub] = subExtWeight[bestSub]! + uInternal - 2 * wToBest;
      }
    }
  }

  return refined;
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

function aggregateGraph(
  graph: UndirectedGraph,
  compact: Int32Array,
  commCount: number,
): UndirectedGraph {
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
 * Safety net verifying that every assigned community forms a single connected
 * component in the original file graph (splits any disconnected components into
 * distinct communities).
 */
function ensureConnectedComponents(
  graph: UndirectedGraph,
  assignment: Int32Array,
  hasIncident: Uint8Array,
): Int32Array {
  const n = graph.nodeCount;
  const visited = new Uint8Array(n);
  const split = new Int32Array(n);
  split.fill(-1);
  let nextId = 0;
  const stack: number[] = [];

  for (let u = 0; u < n; u += 1) {
    if (!hasIncident[u] || visited[u]) continue;
    const origComm = assignment[u]!;
    const compId = nextId;
    nextId += 1;

    visited[u] = 1;
    stack.push(u);
    while (stack.length > 0) {
      const cur = stack.pop()!;
      split[cur] = compId;
      for (const { to } of graph.adj[cur]!) {
        if (!visited[to] && hasIncident[to] && assignment[to] === origComm) {
          visited[to] = 1;
          stack.push(to);
        }
      }
    }
  }

  return split;
}

/**
 * Assign deterministic Leiden community ids (`0..k-1`) to connected nodes.
 *
 * Isolated nodes (zero incident edges) receive `null` so orphan pins stay
 * visually distinct in the unclustered slate tone. Every returned community is
 * guaranteed to be internally connected. Community ids are ordered
 * deterministically by descending member count, then lexicographically by the
 * smallest member id, so palette colors stay stable across refreshes.
 */
export function detectCommunities(
  nodeIds: readonly string[],
  edges: readonly WeightedGraphEdge[],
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
  const originalGraph = buildGraph(sortedIds.length, numericEdges);
  let currentGraph = originalGraph;
  let coarsePartition = new Int32Array(sortedIds.length);
  const assignment = new Int32Array(sortedIds.length);
  for (let i = 0; i < sortedIds.length; i += 1) {
    coarsePartition[i] = i;
    assignment[i] = i;
  }

  const maxLevels = 16;
  for (let level = 0; level < maxLevels; level += 1) {
    const { community: moved } = fastLocalMove(currentGraph, coarsePartition, effectiveResolution);
    const { compact: compactCoarse, count: coarseCount } = renumber(moved);

    // Every super-node stayed in its own community -> converged.
    if (coarseCount === currentGraph.nodeCount) {
      break;
    }

    const refined = refinePartition(currentGraph, compactCoarse, coarseCount, effectiveResolution);
    const { compact: compactRefined, count: refinedCount } = renumber(refined);

    for (let i = 0; i < assignment.length; i += 1) {
      assignment[i] = compactRefined[assignment[i]!]!;
    }

    // No refined sub-communities merged further -> converged at the refined partition.
    if (refinedCount === currentGraph.nodeCount) {
      break;
    }

    // Project coarse communities onto the aggregated refined super-nodes so the
    // next level starts from the coarse partition while preserving connectivity.
    const nextCoarse = new Int32Array(refinedCount);
    for (let u = 0; u < currentGraph.nodeCount; u += 1) {
      nextCoarse[compactRefined[u]!] = compactCoarse[u]!;
    }

    currentGraph = aggregateGraph(currentGraph, compactRefined, refinedCount);
    coarsePartition = nextCoarse;
  }

  const connectedAssignment = ensureConnectedComponents(originalGraph, assignment, hasIncident);

  // Group connected nodes by final community and sort communities deterministically.
  const groups = new Map<number, string[]>();
  for (let i = 0; i < sortedIds.length; i += 1) {
    if (!hasIncident[i]) continue;
    const cid = connectedAssignment[i]!;
    if (cid < 0) continue;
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
