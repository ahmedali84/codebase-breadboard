import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  isCodeFilePath,
  loadAndProjectCbmGraph,
  projectCbmGraph,
  type CbmEdgeRow,
  type CbmNodeRow,
} from '../src/host/projection.js';

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function makeWorkspace(): { root: string; dbPath: string } {
  const root = mkdtempSync(join(tmpdir(), 'breadboard-projection-'));
  temporaryDirectories.push(root);
  mkdirSync(join(root, 'src', 'deep'), { recursive: true });
  mkdirSync(join(root, 'src', 'empty-dir.ts'));
  writeFileSync(join(root, 'src', 'a.ts'), 'export function alpha() {}\n');
  writeFileSync(join(root, 'src', 'b.ts'), 'export function gamma() {}\n');
  writeFileSync(join(root, 'src', 'deep', 'c.ts'), 'export function delta() {}\n');
  writeFileSync(join(root, 'src', 'empty.ts'), '// code file with no declarations\n');
  writeFileSync(join(root, 'index.ts'), 'export const rootVar = 1;\n');
  writeFileSync(join(root, 'package.json'), '{}\n');
  writeFileSync(join(root, 'README.md'), '# Docs\n');
  return { root, dbPath: join(root, 'cbm.db') };
}

function writeCbmDb(
  dbPath: string,
  project: string,
  nodes: readonly CbmNodeRow[],
  edges: readonly CbmEdgeRow[],
): void {
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE projects (name TEXT PRIMARY KEY, indexed_at TEXT NOT NULL, root_path TEXT NOT NULL);
    CREATE TABLE nodes (
      id INTEGER PRIMARY KEY,
      project TEXT NOT NULL,
      label TEXT NOT NULL,
      name TEXT NOT NULL,
      qualified_name TEXT NOT NULL,
      file_path TEXT DEFAULT '',
      start_line INTEGER DEFAULT 0,
      end_line INTEGER DEFAULT 0,
      properties TEXT DEFAULT '{}'
    );
    CREATE TABLE edges (
      id INTEGER PRIMARY KEY,
      project TEXT NOT NULL,
      source_id INTEGER NOT NULL,
      target_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      properties TEXT DEFAULT '{}'
    );
  `);
  db.prepare('INSERT INTO projects (name, indexed_at, root_path) VALUES (?, ?, ?)').run(
    project,
    '2026-01-01T00:00:00.000Z',
    '/workspace',
  );
  const insertNode = db.prepare(
    'INSERT INTO nodes (id, project, label, name, qualified_name, file_path, start_line, end_line, properties) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  for (const n of nodes) {
    insertNode.run(
      n.id,
      project,
      n.label,
      n.name,
      n.qualified_name,
      n.file_path ?? '',
      n.start_line ?? 0,
      n.end_line ?? 0,
      n.properties ?? '{}',
    );
  }
  const insertEdge = db.prepare(
    'INSERT INTO edges (id, project, source_id, target_id, type, properties) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const e of edges) {
    insertEdge.run(e.id, project, e.source_id, e.target_id, e.type, e.properties ?? '{}');
  }
  db.close();
}

const sampleNodes: CbmNodeRow[] = [
  { id: 1, label: 'Project', name: 'demo', qualified_name: 'demo', file_path: '' },
  {
    id: 2,
    label: 'Branch',
    name: 'main',
    qualified_name: 'demo.branch.main',
    file_path: '',
    properties: JSON.stringify({ head_sha: 'abc123def' }),
  },
  // Code File + Module container nodes
  { id: 10, label: 'File', name: 'a.ts', qualified_name: 'file.src/a.ts', file_path: './src/a.ts' },
  { id: 11, label: 'Module', name: 'src/a.ts', qualified_name: 'mod.src/a.ts', file_path: 'src/a.ts', start_line: 1 },
  { id: 12, label: 'File', name: 'b.ts', qualified_name: 'file.src/b.ts', file_path: 'src/b.ts' },
  { id: 13, label: 'File', name: 'c.ts', qualified_name: 'file.src/deep/c.ts', file_path: 'src/deep/c.ts' },
  { id: 14, label: 'File', name: 'empty.ts', qualified_name: 'file.src/empty.ts', file_path: 'src/empty.ts' },
  { id: 15, label: 'File', name: 'index.ts', qualified_name: 'file.index.ts', file_path: 'index.ts' },
  // Non-code files that must be excluded from Standard Map graph
  { id: 16, label: 'File', name: 'package.json', qualified_name: 'file.package.json', file_path: 'package.json' },
  { id: 17, label: 'File', name: 'README.md', qualified_name: 'file.README.md', file_path: 'README.md' },
  { id: 18, label: 'Section', name: 'Docs', qualified_name: 'doc.README.Docs', file_path: 'README.md', start_line: 1 },
  // External / missing / escape / dir / sourceless nodes
  { id: 19, label: 'Module', name: 'node:fs', qualified_name: 'ext.node_fs', file_path: 'node:fs' },
  { id: 20, label: 'File', name: 'gone.ts', qualified_name: 'file.src/gone.ts', file_path: 'src/gone.ts' },
  { id: 21, label: 'File', name: 'outside.ts', qualified_name: 'file.outside', file_path: '../outside.ts' },
  { id: 22, label: 'Folder', name: 'src', qualified_name: 'dir.src', file_path: 'src' },
  // Code declarations
  { id: 30, label: 'Function', name: 'alpha', qualified_name: 'src.a.alpha', file_path: 'src/a.ts', start_line: 1 },
  { id: 31, label: 'Function', name: 'beta', qualified_name: 'src.a.beta', file_path: 'src/a.ts', start_line: 5 },
  { id: 32, label: 'Function', name: 'gamma', qualified_name: 'src.b.gamma', file_path: 'src/b.ts', start_line: 2 },
  { id: 33, label: 'Function', name: 'delta', qualified_name: 'src.deep.c.delta', file_path: 'src/deep/c.ts', start_line: 3 },
  // Variable nodes (excluded from expanded symbol rows, but still contribute cross-file USAGE/IMPORTS)
  { id: 40, label: 'Variable', name: 'rootVar', qualified_name: 'index.rootVar', file_path: 'index.ts', start_line: 1 },
  { id: 41, label: 'Variable', name: 'secretHelper', qualified_name: 'src.a.secretHelper', file_path: 'src/a.ts', start_line: 9 },
];

const sampleEdges: CbmEdgeRow[] = [
  // File-level IMPORTS on Module/File nodes + cross-file CALLS
  { id: 1, source_id: 11, target_id: 12, type: 'IMPORTS' },
  { id: 2, source_id: 30, target_id: 32, type: 'CALLS', properties: JSON.stringify({ confidence: 0.95 }) },
  // Intra-file CALLS + inferred CALL_REFERENCE
  { id: 3, source_id: 30, target_id: 31, type: 'CALLS', properties: JSON.stringify({ confidence: 0.95 }) },
  { id: 4, source_id: 30, target_id: 31, type: 'CALL_REFERENCE' },
  // Low-confidence CALLS -> INFERRED
  { id: 5, source_id: 32, target_id: 33, type: 'CALLS', properties: JSON.stringify({ confidence: 0.5 }) },
  // Cross-file USAGE to a Variable still creates a file-level wire (src/a.ts -> index.ts)
  // without creating a symbol edge because Variable is excluded from declarations.
  { id: 6, source_id: 30, target_id: 40, type: 'USAGE' },
  // Structural / git-history / doc edges that must NOT become dependency wires
  { id: 7, source_id: 10, target_id: 30, type: 'DEFINES' },
  { id: 8, source_id: 12, target_id: 14, type: 'FILE_CHANGES_WITH', properties: JSON.stringify({ co_changes: 5 }) },
  { id: 9, source_id: 18, target_id: 10, type: 'MENTIONS' },
  // Edges touching dropped external/missing/escape/non-code nodes
  { id: 10, source_id: 30, target_id: 19, type: 'IMPORTS' },
  { id: 11, source_id: 30, target_id: 20, type: 'IMPORTS' },
  { id: 12, source_id: 21, target_id: 30, type: 'IMPORTS' },
  { id: 13, source_id: 17, target_id: 16, type: 'REFERENCES_FILE' },
];

async function load(root: string, dbPath: string) {
  writeCbmDb(dbPath, 'demo', sampleNodes, sampleEdges);
  return loadAndProjectCbmGraph(dbPath, 'demo', '2026-01-01T00:00:00.000Z', root);
}

describe('isCodeFilePath', () => {
  test('distinguishes source code from docs, configs, and dotfiles', () => {
    expect(isCodeFilePath('src/index.ts')).toBe(true);
    expect(isCodeFilePath('scripts/build.mjs')).toBe(true);
    expect(isCodeFilePath('Makefile')).toBe(true);
    expect(isCodeFilePath('Dockerfile')).toBe(true);
    expect(isCodeFilePath('README.md')).toBe(false);
    expect(isCodeFilePath('PLAN.md')).toBe(false);
    expect(isCodeFilePath('package.json')).toBe(false);
    expect(isCodeFilePath('cordis.patch.yml')).toBe(false);
    expect(isCodeFilePath('.gitignore')).toBe(false);
    expect(isCodeFilePath('.cbmignore')).toBe(false);
    expect(isCodeFilePath('LICENSE')).toBe(false);
  });
});

describe('CBM SQLite projection', () => {
  test('keeps only existing workspace code files and drops docs, configs, stubs, and escapes', async () => {
    const { root, dbPath } = makeWorkspace();
    const graph = await load(root, dbPath);

    expect(graph.rails.map((rail) => rail.id)).toEqual(['(root)', 'src']);
    const files = graph.rails.flatMap((rail) =>
      rail.sections.flatMap((section) => section.pins.map((pin) => pin.filePath)),
    );
    expect(files.sort()).toEqual(['index.ts', 'src/a.ts', 'src/b.ts', 'src/deep/c.ts', 'src/empty.ts']);
    expect(files).not.toContain('package.json');
    expect(files).not.toContain('README.md');
    expect(files).not.toContain('node:fs');
    expect(files).not.toContain('src/gone.ts');
    expect(files).not.toContain('../outside.ts');
    expect(graph.builtAtCommit).toBe('abc123def');
  });

  test('excludes Variable, Module, and Section nodes from symbols while keeping code file pins', async () => {
    const { root, dbPath } = makeWorkspace();
    const graph = await load(root, dbPath);
    const pins = graph.rails.flatMap((rail) => rail.sections.flatMap((section) => section.pins));
    const byPath = new Map(pins.map((pin) => [pin.filePath, pin]));

    expect(byPath.get('src/a.ts')!.symbols.map((s) => s.label)).toEqual(['alpha', 'beta']);
    expect(byPath.get('src/a.ts')!.symbols.map((s) => s.sourceLocation)).toEqual(['L1', 'L5']);
    expect(byPath.get('index.ts')!.symbols).toEqual([]);
    expect(byPath.get('src/empty.ts')!.symbols).toEqual([]);
    expect(graph.stats.fileCount).toBe(5);
    expect(graph.stats.symbolCount).toBe(4);
    expect(graph.stats.totalNodes).toBe(9);
  });

  test('aggregates directed file wires from IMPORTS and cross-file dependencies while ignoring non-dependency edges', async () => {
    const { root, dbPath } = makeWorkspace();
    const graph = await load(root, dbPath);

    expect(graph.edges.map((edge) => [edge.source, edge.target, edge.weight])).toEqual([
      ['src/a.ts', 'index.ts', 1],
      ['src/a.ts', 'src/b.ts', 2],
      ['src/b.ts', 'src/deep/c.ts', 1],
    ]);
    expect(graph.stats.edgeCount).toBe(3);
    expect(graph.stats.orphanCount).toBe(1); // src/empty.ts (FILE_CHANGES_WITH ignored)
  });

  test('projects declaration-to-declaration symbol edges with solid/dashed confidence mapping', async () => {
    const { root, dbPath } = makeWorkspace();
    const graph = await load(root, dbPath);

    expect(
      graph.symbolEdges.map((edge) => [edge.source, edge.target, edge.relation, edge.confidence]),
    ).toEqual([
      ['src.a.alpha', 'src.a.beta', 'call_reference', 'INFERRED'],
      ['src.a.alpha', 'src.a.beta', 'calls', 'EXTRACTED'],
      ['src.a.alpha', 'src.b.gamma', 'calls', 'EXTRACTED'],
      ['src.b.gamma', 'src.deep.c.delta', 'calls', 'INFERRED'],
    ]);
    expect(graph.stats.symbolEdgeCount).toBe(4);
  });

  test('normalizes symbol sizes within their own file and computes Louvain communities', () => {
    const graph = projectCbmGraph(
      {
        nodes: [
          { id: 1, label: 'Function', name: 'alpha', qualified_name: 'a.alpha', file_path: 'src/a.ts', start_line: 1 },
          { id: 2, label: 'Function', name: 'beta', qualified_name: 'a.beta', file_path: 'src/a.ts', start_line: 2 },
          { id: 3, label: 'Function', name: 'gamma', qualified_name: 'a.gamma', file_path: 'src/a.ts', start_line: 3 },
          { id: 4, label: 'Function', name: 'delta', qualified_name: 'b.delta', file_path: 'src/b.ts', start_line: 1 },
        ],
        edges: [
          { id: 1, source_id: 1, target_id: 2, type: 'CALLS' },
          { id: 2, source_id: 1, target_id: 3, type: 'CALLS' },
        ],
      },
      '2026-01-01T00:00:00.000Z',
    );
    const pins = graph.rails.flatMap((rail) => rail.sections.flatMap((section) => section.pins));
    const aPin = pins.find((pin) => pin.filePath === 'src/a.ts')!;
    const bPin = pins.find((pin) => pin.filePath === 'src/b.ts')!;

    expect(aPin.symbols.map((symbol) => [symbol.label, symbol.normalizedSize])).toEqual([
      ['alpha', 1],
      ['beta', 0.5],
      ['gamma', 0.5],
    ]);
    expect(bPin.symbols[0]!.normalizedSize).toBe(0);
    // Both files have zero cross-file edges, so both are orphans with null community.
    expect(aPin.community).toBeNull();
    expect(bPin.community).toBeNull();
  });

  test('a deleted file disappears on the next SQLite load', async () => {
    const { root, dbPath } = makeWorkspace();
    unlinkSync(join(root, 'src', 'b.ts'));

    const graph = await load(root, dbPath);
    const files = graph.rails.flatMap((rail) =>
      rail.sections.flatMap((section) => section.pins.map((pin) => pin.filePath)),
    );
    expect(files).not.toContain('src/b.ts');
    expect(graph.stats.fileCount).toBe(4);
    expect(graph.stats.edgeCount).toBe(1); // only src/a.ts -> index.ts survives
  });
});
