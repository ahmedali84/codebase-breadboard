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
});
