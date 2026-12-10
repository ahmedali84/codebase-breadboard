import { describe, expect, test } from 'bun:test';
import { detectCommunities } from '../src/host/louvain.js';

describe('detectCommunities (Louvain)', () => {
  test('separates two densely connected cliques into distinct communities', () => {
    const nodes = ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4', 'orphan'];
    const edges = [
      // Clique A
      { source: 'a1', target: 'a2', weight: 3 },
      { source: 'a1', target: 'a3', weight: 3 },
      { source: 'a1', target: 'a4', weight: 3 },
      { source: 'a2', target: 'a3', weight: 3 },
      { source: 'a2', target: 'a4', weight: 3 },
      { source: 'a3', target: 'a4', weight: 3 },
      // Clique B
      { source: 'b1', target: 'b2', weight: 3 },
      { source: 'b1', target: 'b3', weight: 3 },
      { source: 'b1', target: 'b4', weight: 3 },
      { source: 'b2', target: 'b3', weight: 3 },
      { source: 'b2', target: 'b4', weight: 3 },
      { source: 'b3', target: 'b4', weight: 3 },
      // Single weak bridge
      { source: 'a1', target: 'b1', weight: 1 },
    ];

    const communities = detectCommunities(nodes, edges);
    expect(communities.get('orphan')).toBeNull();
    expect(communities.get('a1')).toBe(communities.get('a2'));
    expect(communities.get('a1')).toBe(communities.get('a3'));
    expect(communities.get('a1')).toBe(communities.get('a4'));
    expect(communities.get('b1')).toBe(communities.get('b2'));
    expect(communities.get('b1')).toBe(communities.get('b3'));
    expect(communities.get('b1')).toBe(communities.get('b4'));
    expect(communities.get('a1')).not.toBe(communities.get('b1'));
  });

  test('is deterministic regardless of input node and edge ordering', () => {
    const nodesA = ['src/a.ts', 'src/b.ts', 'lib/x.ts', 'lib/y.ts'];
    const nodesB = [...nodesA].reverse();
    const edgesA = [
      { source: 'src/a.ts', target: 'src/b.ts', weight: 2 },
      { source: 'lib/x.ts', target: 'lib/y.ts', weight: 2 },
    ];
    const edgesB = [...edgesA].reverse();

    const first = detectCommunities(nodesA, edgesA);
    const second = detectCommunities(nodesB, edgesB);
    expect([...first.entries()]).toEqual([...second.entries()]);
  });

  test('returns null for every node when there are no edges', () => {
    const result = detectCommunities(['a.ts', 'b.ts'], []);
    expect(result.get('a.ts')).toBeNull();
    expect(result.get('b.ts')).toBeNull();
  });

  test('guarantees every detected community is internally connected even when a bridge hub joins another clique', () => {
    // Two separate mini-clusters (auth, billing) both touch a shared hub `logger`
    // which itself is heavily connected to a core cluster (`core1..core5`).
    const nodes = [
      'auth1',
      'auth2',
      'billing1',
      'billing2',
      'logger',
      'core1',
      'core2',
      'core3',
      'core4',
      'core5',
    ];
    const edges = [
      { source: 'auth1', target: 'auth2', weight: 2 },
      { source: 'auth1', target: 'logger', weight: 1 },
      { source: 'billing1', target: 'billing2', weight: 2 },
      { source: 'billing1', target: 'logger', weight: 1 },
      // Dense core + strong ties to logger
      { source: 'logger', target: 'core1', weight: 5 },
      { source: 'logger', target: 'core2', weight: 5 },
      { source: 'core1', target: 'core2', weight: 4 },
      { source: 'core1', target: 'core3', weight: 4 },
      { source: 'core2', target: 'core3', weight: 4 },
      { source: 'core3', target: 'core4', weight: 4 },
      { source: 'core4', target: 'core5', weight: 4 },
      { source: 'core5', target: 'core1', weight: 4 },
    ];

    const adj = new Map<string, Set<string>>();
    for (const id of nodes) adj.set(id, new Set());
    for (const e of edges) {
      adj.get(e.source)!.add(e.target);
      adj.get(e.target)!.add(e.source);
    }

    for (const resolution of [0.5, 1.0, 1.8, 2.5]) {
      const result = detectCommunities(nodes, edges, resolution);
      const membersByComm = new Map<number, string[]>();
      for (const [id, cid] of result.entries()) {
        expect(cid).not.toBeNull();
        const list = membersByComm.get(cid!) ?? [];
        list.push(id);
        membersByComm.set(cid!, list);
      }

      // Verify every single community is one connected component via BFS.
      for (const [, members] of membersByComm) {
        const memberSet = new Set(members);
        const visited = new Set<string>([members[0]!]);
        const queue = [members[0]!];
        while (queue.length > 0) {
          const cur = queue.pop()!;
          for (const next of adj.get(cur)!) {
            if (memberSet.has(next) && !visited.has(next)) {
              visited.add(next);
              queue.push(next);
            }
          }
        }
        expect(visited.size).toBe(members.length);
      }
    }
  });

  test('higher resolution produces finer (at least as many) communities on a multi-clique ring', () => {
    const nodes: string[] = [];
    const edges: Array<{ source: string; target: string; weight: number }> = [];
    const cliques = 4;
    const cliqueSize = 4;
    for (let c = 0; c < cliques; c += 1) {
      for (let i = 0; i < cliqueSize; i += 1) nodes.push(`c${c}_${i}`);
      for (let i = 0; i < cliqueSize; i += 1) {
        for (let j = i + 1; j < cliqueSize; j += 1) {
          edges.push({ source: `c${c}_${i}`, target: `c${c}_${j}`, weight: 3 });
        }
      }
      // Weak ring link to next clique
      edges.push({
        source: `c${c}_0`,
        target: `c${(c + 1) % cliques}_0`,
        weight: 1,
      });
    }

    const coarse = new Set(detectCommunities(nodes, edges, 0.4).values());
    const fine = new Set(detectCommunities(nodes, edges, 2.0).values());
    expect(fine.size).toBeGreaterThanOrEqual(coarse.size);
    expect(fine.size).toBeGreaterThanOrEqual(4);
  });
});
