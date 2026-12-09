import { describe, expect, test } from 'bun:test';
import { applyDiffOverlay, classifySymbolDiff } from '../src/host/diff-overlay.js';
import type { GitDiffHunk } from '../src/host/git-diff.js';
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
    expect(
      allPins(base).every((pin) => pin.symbols.every((symbol) => symbol.diffStatus === undefined)),
    ).toBe(true);
  });

  test('classifies added, modified, interior-deleted, and unchanged symbols from hunks', () => {
    const hunks: GitDiffHunk[] = [
      // Pure insertion covering lines 12..18
      { oldStart: 11, oldCount: 0, newStart: 12, newCount: 7 },
      // Partial insertion inside lines 25..35
      { oldStart: 27, oldCount: 0, newStart: 28, newCount: 2 },
      // Replacement hunk touching lines 42..43
      { oldStart: 40, oldCount: 2, newStart: 42, newCount: 2 },
      // Pure deletion strictly inside lines 50..60 (after line 54)
      { oldStart: 52, oldCount: 3, newStart: 54, newCount: 0 },
      // Pure deletion right AFTER line 70 (must not mark 62..70 as modified)
      { oldStart: 69, oldCount: 4, newStart: 70, newCount: 0 },
    ];

    expect(classifySymbolDiff({ startLine: 1, endLine: 10 }, hunks)).toBe('unchanged');
    expect(classifySymbolDiff({ startLine: 12, endLine: 18 }, hunks)).toBe('added');
    expect(classifySymbolDiff({ startLine: 13, endLine: 17 }, hunks)).toBe('added');
    expect(classifySymbolDiff({ startLine: 25, endLine: 35 }, hunks)).toBe('modified');
    expect(classifySymbolDiff({ startLine: 40, endLine: 45 }, hunks)).toBe('modified');
    expect(classifySymbolDiff({ startLine: 50, endLine: 60 }, hunks)).toBe('modified');
    expect(classifySymbolDiff({ startLine: 62, endLine: 70 }, hunks)).toBe('unchanged');
    expect(classifySymbolDiff({ startLine: 71, endLine: 80 }, hunks)).toBe('unchanged');
    expect(classifySymbolDiff({}, hunks)).toBe('unchanged');

    // Merged edit + appended declaration where Git slides the closing `}` onto `endLine`
    const braceSlideHunks: GitDiffHunk[] = [
      { oldStart: 6, oldCount: 1, newStart: 6, newCount: 6, removedLines: ['  return a - b;'] },
    ];
    expect(classifySymbolDiff({ label: 'sub', startLine: 5, endLine: 8 }, braceSlideHunks)).toBe(
      'modified',
    );
    expect(classifySymbolDiff({ label: 'mul', startLine: 10, endLine: 12 }, braceSlideHunks)).toBe(
      'added',
    );

    // Full rewrite of an existing symbol keeps `modified` because removedLines mentions its name
    const rewriteHunks: GitDiffHunk[] = [
      {
        oldStart: 10,
        oldCount: 3,
        newStart: 10,
        newCount: 3,
        removedLines: ['export function sub(a: number) {', '  return a;', '}'],
      },
    ];
    expect(classifySymbolDiff({ label: 'sub', startLine: 10, endLine: 12 }, rewriteHunks)).toBe(
      'modified',
    );
  });

  test('applies per-symbol statuses across added, modified, unchanged files and promotes out-of-line owners', () => {
    const graph = projectCbmGraph(
      {
        builtAtCommit: 'abc123',
        nodes: [
          // Modified file with untouched, modified, added functions, plus an out-of-line owner/method
          { id: 1, label: 'Function', name: 'untouched', qualified_name: 'm.untouched', file_path: 'src/mod.ts', start_line: 1, end_line: 8 },
          { id: 2, label: 'Function', name: 'edited', qualified_name: 'm.edited', file_path: 'src/mod.ts', start_line: 10, end_line: 20 },
          { id: 3, label: 'Function', name: 'addedFn', qualified_name: 'm.addedFn', file_path: 'src/mod.ts', start_line: 22, end_line: 28 },
          { id: 4, label: 'Struct', name: 'Service', qualified_name: 'm.Service', file_path: 'src/mod.ts', start_line: 30, end_line: 34 },
          { id: 5, label: 'Method', name: 'run', qualified_name: 'm.Service.run', file_path: 'src/mod.ts', start_line: 50, end_line: 56 },
          { id: 6, label: 'Method', name: 'idle', qualified_name: 'm.Service.idle', file_path: 'src/mod.ts', start_line: 58, end_line: 62 },
          // Added file
          { id: 7, label: 'Function', name: 'fresh', qualified_name: 'n.fresh', file_path: 'src/added.ts', start_line: 1, end_line: 5 },
          // Unchanged file
          { id: 8, label: 'Function', name: 'steady', qualified_name: 'u.steady', file_path: 'src/unchanged.ts', start_line: 1, end_line: 5 },
        ],
        edges: [
          { id: 1, source_id: 4, target_id: 5, type: 'DEFINES_METHOD' },
          { id: 2, source_id: 4, target_id: 6, type: 'DEFINES_METHOD' },
        ],
      },
      '2026-01-01T00:00:00.000Z',
    );

    const hunksByPath = new Map<string, GitDiffHunk[]>([
      [
        'src/mod.ts',
        [
          { oldStart: 14, oldCount: 1, newStart: 14, newCount: 1 },
          { oldStart: 21, oldCount: 0, newStart: 22, newCount: 7 },
          { oldStart: 45, oldCount: 1, newStart: 52, newCount: 2 },
        ],
      ],
    ]);

    const { graph: overlaid } = applyDiffOverlay(
      graph,
      [
        { path: 'src/mod.ts', status: 'modified' },
        { path: 'src/added.ts', status: 'added' },
      ],
      hunksByPath,
    );

    const byPath = new Map(allPins(overlaid).map((pin) => [pin.filePath, pin]));
    const modStatuses = Object.fromEntries(
      byPath.get('src/mod.ts')!.symbols.map((symbol) => [symbol.label, symbol.diffStatus]),
    );
    expect(modStatuses).toEqual({
      addedFn: 'added',
      edited: 'modified',
      Service: 'modified',
      idle: 'unchanged',
      run: 'modified',
      untouched: 'unchanged',
    });
    expect(byPath.get('src/added.ts')!.symbols.map((s) => s.diffStatus)).toEqual(['added']);
    expect(byPath.get('src/unchanged.ts')!.symbols.map((s) => s.diffStatus)).toEqual(['unchanged']);
  });
});
