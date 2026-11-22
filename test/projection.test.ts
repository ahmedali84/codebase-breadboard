import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadAndProjectGraph, projectGraphJson } from '../src/host/projection.js';

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function makeWorkspace(): { root: string; graphPath: string } {
  const root = mkdtempSync(join(tmpdir(), 'breadboard-projection-'));
  temporaryDirectories.push(root);
  mkdirSync(join(root, 'src', 'deep'), { recursive: true });
  mkdirSync(join(root, 'src', 'empty-dir.ts'));
  writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 1;\n');
  writeFileSync(join(root, 'src', 'b.ts'), 'export const b = 2;\n');
  writeFileSync(join(root, 'src', 'deep', 'c.ts'), 'export const c = 3;\n');
  writeFileSync(join(root, 'package.json'), '{}\n');
  return { root, graphPath: join(root, 'graph.json') };
}

const rawGraph = {
  directed: true,
  built_at_commit: 'abc123',
  nodes: [
    { id: 'a1', label: 'alpha', source_file: './src/a.ts', community: 0, community_name: 'Alpha', source_location: 'L1' },
    { id: 'a2', label: 'beta', source_file: 'src/a.ts', community: 0, community_name: 'Alpha', source_location: 'L2' },
    { id: 'src_a', label: 'a.ts', source_file: 'src/a.ts', community: 0, community_name: 'Alpha', source_location: 'L1' },
    { id: 'b1', label: 'gamma', source_file: 'src/b.ts', community: 1, community_name: 'Beta' },
    { id: 'c1', label: 'delta', source_file: 'src/deep/c.ts', community: 2 },
    { id: 'pkg1', label: 'name', source_file: 'package.json' },
    { id: 'ext1', label: 'node:fs', source_file: 'node:fs' },
    { id: 'missing1', label: 'gone', source_file: 'src/gone.ts' },
    { id: 'escape1', label: 'escape', source_file: '../outside.ts' },
    { id: 'dir1', label: 'directory', source_file: 'src' },
    { id: 'nosrc', label: 'no source' },
    {
      id: 'r1',
      label: 'why alpha exists',
      source_file: 'src/a.ts',
      source_location: 'L3',
      file_type: 'rationale',
    },
  ],
  links: [
    { source: 'a1', target: 'b1', relation: 'imports', weight: 2 },
    { source: 'a2', target: 'b1', relation: 'imports', weight: 1 },
    { source: 'a1', target: 'a2', relation: 'calls', weight: 1 },
    { source: 'a1', target: 'a2', relation: 'references', confidence: 'INFERRED', weight: 1 },
    { source: 'b1', target: 'c1', relation: 'calls', weight: 1 },
    { source: 'a1', target: 'ext1', relation: 'imports', weight: 1 },
    { source: 'ext1', target: 'a1', relation: 'imports', weight: 1 },
    { source: 'a1', target: 'missing1', relation: 'imports', weight: 1 },
    { source: 'escape1', target: 'a1', relation: 'imports', weight: 1 },
    { source: 'b1', target: 'dir1', relation: 'contains', weight: 1 },
    { source: 'nosrc', target: 'a1', relation: 'imports', weight: 1 },
    { source: 'r1', target: 'a1', relation: 'rationale_for', weight: 1 },
    { source: 'r1', target: 'b1', relation: 'rationale_for', weight: 1 },
  ],
};

function load(root: string, graphPath: string) {
  writeFileSync(graphPath, JSON.stringify(rawGraph));
  return loadAndProjectGraph(graphPath, '2026-01-01T00:00:00.000Z', root);
}

describe('projection workspace filtering', () => {
  test('drops stubs, missing files, escapes, directories and sourceless nodes', () => {
    const { root, graphPath } = makeWorkspace();
    const graph = load(root, graphPath);

    expect(graph.rails.map((rail) => rail.id)).toEqual(['(root)', 'src']);
    const files = graph.rails.flatMap((rail) => rail.sections.flatMap((section) => section.pins.map((pin) => pin.filePath)));
    expect(files.sort()).toEqual(['package.json', 'src/a.ts', 'src/b.ts', 'src/deep/c.ts']);
    expect(files).not.toContain('node:fs');
    expect(files).not.toContain('src/gone.ts');
    expect(files).not.toContain('../outside.ts');
  });

  test('keeps only edges whose endpoints survived and preserves direction', () => {
    const { root, graphPath } = makeWorkspace();
    const graph = load(root, graphPath);

    expect(graph.stats.edgeCount).toBe(2);
    expect(graph.edges.map((edge) => [edge.source, edge.target])).toEqual([
      ['src/a.ts', 'src/b.ts'],
      ['src/b.ts', 'src/deep/c.ts'],
    ]);
    expect(graph.edges[0]!.weight).toBe(3);
    expect(graph.directed).toBe(true);
    expect(graph.builtAtCommit).toBe('abc123');
  });

  test('projects filtered declaration-level symbol edges with confidence', () => {
    const { root, graphPath } = makeWorkspace();
    const graph = load(root, graphPath);

    expect(
      graph.symbolEdges.map((edge) => [edge.source, edge.target, edge.relation, edge.confidence]),
    ).toEqual([
      ['a1', 'a2', 'calls', 'UNKNOWN'],
      ['a1', 'a2', 'references', 'INFERRED'],
      ['b1', 'c1', 'calls', 'UNKNOWN'],
    ]);
    expect(graph.stats.symbolEdgeCount).toBe(3);
  });

  test('normalizes symbol sizes within their own file', () => {
    const graph = projectGraphJson(
      {
        directed: true,
        nodes: [
          { id: 'a1', label: 'alpha', source_file: 'src/a.ts' },
          { id: 'a2', label: 'beta', source_file: 'src/a.ts' },
          { id: 'a3', label: 'gamma', source_file: 'src/a.ts' },
          { id: 'b1', label: 'delta', source_file: 'src/b.ts' },
        ],
        links: [
          { source: 'a1', target: 'a2', relation: 'calls' },
          { source: 'a1', target: 'a3', relation: 'calls' },
        ],
      },
      '2026-01-01T00:00:00.000Z',
    );
    const aPin = graph.rails
      .find((rail) => rail.id === 'src')!
      .sections.flatMap((section) => section.pins)
      .find((pin) => pin.filePath === 'src/a.ts')!;
    const bPin = graph.rails
      .find((rail) => rail.id === 'src')!
      .sections.flatMap((section) => section.pins)
      .find((pin) => pin.filePath === 'src/b.ts')!;

    expect(aPin.symbols.map((symbol) => [symbol.label, symbol.normalizedSize])).toEqual([
      ['alpha', 1],
      ['beta', 0.5],
      ['gamma', 0.5],
    ]);
    expect(bPin.symbols[0]!.normalizedSize).toBe(0);
  });

  test('groups real files into rails and sections with stable ordering', () => {
    const { root, graphPath } = makeWorkspace();
    const graph = load(root, graphPath);
    const srcSections = graph.rails.find((rail) => rail.id === 'src')!.sections;

    expect(srcSections.map((section) => section.label)).toEqual(['', 'deep']);
    expect(srcSections[0]!.pins.map((pin) => pin.fileName)).toEqual(['a.ts', 'b.ts']);
    expect(graph.stats).toMatchObject({
      fileCount: 4,
      symbolCount: 5,
      totalNodes: 9,
      edgeCount: 2,
      orphanCount: 1,
      communityCount: 3,
      railCount: 2,
    });
  });

  test('computes degree sizing and orphan cues from the surviving graph', () => {
    const { root, graphPath } = makeWorkspace();
    const graph = load(root, graphPath);
    const pins = graph.rails.flatMap((rail) => rail.sections.flatMap((section) => section.pins));
    const byPath = new Map(pins.map((pin) => [pin.filePath, pin]));

    expect(byPath.get('src/b.ts')!.totalDegree).toBe(2);
    expect(byPath.get('src/b.ts')!.normalizedSize).toBe(1);
    expect(byPath.get('src/a.ts')!.normalizedSize).toBe(0.5);
    expect(byPath.get('package.json')!.isOrphan).toBe(true);
    expect(byPath.get('src/a.ts')!.isOrphan).toBe(false);
    expect(byPath.get('src/a.ts')!.communityColor).not.toBe(byPath.get('src/b.ts')!.communityColor);
  });

  test('drops Graphify file-level nodes from a pin but keeps the file pin', () => {
    const { root, graphPath } = makeWorkspace();
    const graph = load(root, graphPath);
    const pins = graph.rails.flatMap((rail) => rail.sections.flatMap((section) => section.pins));
    const byPath = new Map(pins.map((pin) => [pin.filePath, pin]));
    const a = byPath.get('src/a.ts')!;

    expect(a.symbols.map((symbol) => symbol.id)).not.toContain('src_a');
    expect(a.symbols.map((symbol) => symbol.id)).toEqual(['a1', 'a2']);
    expect(a.symbolCount).toBe(2);
    expect(graph.stats.fileCount).toBe(4);
    expect(graph.stats.symbolCount).toBe(5);
    expect(graph.stats.totalNodes).toBe(9);
  });

  test('drops Graphify rationale annotations from symbols and degrees', () => {
    const { root, graphPath } = makeWorkspace();
    const graph = load(root, graphPath);
    const pins = graph.rails.flatMap((rail) => rail.sections.flatMap((section) => section.pins));
    const byPath = new Map(pins.map((pin) => [pin.filePath, pin]));
    const a = byPath.get('src/a.ts')!;
    const b = byPath.get('src/b.ts')!;

    expect(a.symbols.map((symbol) => symbol.id)).toEqual(['a1', 'a2']);
    expect(a.symbolCount).toBe(2);
    expect(a.symbols.find((symbol) => symbol.id === 'a1')!.inDegree).toBe(0);
    expect(b.symbols.find((symbol) => symbol.id === 'b1')!.inDegree).toBe(2);

    // The rationale_for links must not become a cross-file wire or inflate the
    // existing a.ts -> b.ts weight.
    expect(graph.stats.edgeCount).toBe(2);
    expect(graph.edges[0]!.weight).toBe(3);
    expect(graph.stats.symbolCount).toBe(5);
    expect(graph.stats.totalNodes).toBe(9);
  });

  test('a deleted file disappears on the next load', () => {
    const { root, graphPath } = makeWorkspace();
    unlinkSync(join(root, 'src', 'b.ts'));

    const graph = load(root, graphPath);
    const files = graph.rails.flatMap((rail) => rail.sections.flatMap((section) => section.pins.map((pin) => pin.filePath)));
    expect(files).not.toContain('src/b.ts');
    expect(graph.stats.fileCount).toBe(3);
    expect(graph.stats.edgeCount).toBe(0);
    expect(graph.stats.orphanCount).toBe(3);
  });
});
