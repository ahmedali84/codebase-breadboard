import { describe, expect, test } from 'bun:test';
import { applyDiffOverlay } from '../src/host/diff-overlay.js';
import { projectCbmGraph } from '../src/host/projection.js';
import type { BreadboardPin, ProjectedGraph } from '../src/shared/types.js';

const rawGraph = {
  builtAtCommit: 'abc123',
  nodes: [
    { id: 1, label: 'Function', name: 'alpha', qualified_name: 'src.a.alpha', file_path: 'src/a.ts', start_line: 1 },
    { id: 2, label: 'Function', name: 'beta', qualified_name: 'src.b.beta', file_path: 'src/b.ts', start_line: 1 },
    { id: 3, label: 'Function', name: 'gamma', qualified_name: 'src.c.gamma', file_path: 'src/c.ts', start_line: 1 },
  ],
  edges: [{ id: 1, source_id: 1, target_id: 2, type: 'CALLS', properties: '{"confidence":0.95}' }],
};

function baseGraph(): ProjectedGraph {
  return projectCbmGraph(rawGraph, '2026-01-01T00:00:00.000Z');
}

function allPins(graph: ProjectedGraph): BreadboardPin[] {
  return graph.rails.flatMap((rail) => rail.sections.flatMap((section) => section.pins));
}

describe('diff overlay', () => {
  test('tags existing pins and synthesizes missing changed paths', () => {
    const base = baseGraph();
    const { graph, counts } = applyDiffOverlay(base, [
      { path: 'src/a.ts', status: 'modified' },
      { path: 'src/b.ts', status: 'deleted' },
      { path: 'src/new.ts', status: 'added' },
      { path: 'README.md', status: 'modified' },
    ]);
    const byPath = new Map(allPins(graph).map((pin) => [pin.filePath, pin]));

    expect(byPath.get('src/a.ts')!.diffStatus).toBe('modified');
    expect(byPath.get('src/b.ts')!.diffStatus).toBe('deleted');
    expect(byPath.get('src/c.ts')!.diffStatus).toBe('unchanged');
    expect(byPath.get('src/new.ts')!.diffStatus).toBe('added');
    expect(byPath.get('README.md')!.diffStatus).toBe('modified');

    expect(byPath.get('src/b.ts')!.symbols).toHaveLength(1);
    expect(byPath.get('src/new.ts')!.symbols).toEqual([]);
    expect(byPath.get('README.md')!.isOrphan).toBe(true);

    expect(counts).toEqual({ added: 1, modified: 2, deleted: 1, unchanged: 1 });
  });

  test('regroups rails deterministically and keeps edges untouched', () => {
    const base = baseGraph();
    const { graph } = applyDiffOverlay(base, [
      { path: 'src/new.ts', status: 'added' },
      { path: 'README.md', status: 'modified' },
    ]);

    expect(graph.rails.map((rail) => rail.id)).toEqual(['(root)', 'src']);
    const srcPins = graph.rails
      .find((rail) => rail.id === 'src')!
      .sections.flatMap((section) => section.pins);
    expect(srcPins.map((pin) => pin.fileName)).toEqual(['a.ts', 'b.ts', 'c.ts', 'new.ts']);
    expect(graph.edges).toEqual(base.edges);
    expect(graph.symbolEdges).toEqual(base.symbolEdges);
    expect(graph.communities).toEqual(base.communities);
  });

  test('recomputes file, symbol, orphan and rail stats', () => {
    const base = baseGraph();
    const { graph } = applyDiffOverlay(base, [
      { path: 'src/new.ts', status: 'added' },
      { path: 'README.md', status: 'modified' },
    ]);

    expect(graph.stats).toMatchObject({
      fileCount: 5,
      symbolCount: 3,
      totalNodes: 8,
      edgeCount: 1,
      railCount: 2,
      orphanCount: 3,
    });
  });

  test('marks every pin unchanged for an empty comparison', () => {
    const { graph, counts } = applyDiffOverlay(baseGraph(), []);

    expect(counts).toEqual({ added: 0, modified: 0, deleted: 0, unchanged: 3 });
    expect(allPins(graph).every((pin) => pin.diffStatus === 'unchanged')).toBe(true);
  });

  test('does not mutate the base projection', () => {
    const base = baseGraph();
    applyDiffOverlay(base, [{ path: 'src/a.ts', status: 'modified' }]);

    expect(allPins(base).every((pin) => pin.diffStatus === undefined)).toBe(true);
  });
});
