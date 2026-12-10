import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  deleteCustomCommunityScheme,
  normalizeHexColor,
  readCommunitySchemes,
  saveCustomCommunityScheme,
  slugifySchemeId,
} from '../src/host/communities.js';
import {
  applyCommunityLensToGraph,
  buildLegendItems,
  buildRefreshSchemePrompt,
  computeCustomSchemeStaleness,
  evaluateCommunityLens,
  UNCLUSTERED_COLOR,
} from '../src/shared/lenses.js';
import type { BreadboardPin, CustomCommunityScheme, ProjectedGraph } from '../src/shared/types.js';

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function tempCommunitiesPath(): string {
  const root = mkdtempSync(join(tmpdir(), 'breadboard-communities-'));
  temporaryDirectories.push(root);
  return join(root, 'data', 'communities.json');
}

function makePin(id: string): BreadboardPin {
  const slash = id.lastIndexOf('/');
  return {
    id,
    filePath: id,
    fileName: slash >= 0 ? id.slice(slash + 1) : id,
    railId: slash >= 0 ? id.slice(0, id.indexOf('/')) : '(root)',
    sectionId: '(root)',
    community: null,
    communityColor: UNCLUSTERED_COLOR,
    symbolCount: 1,
    symbols: [
      {
        id: `${id}::main`,
        label: 'main',
        kind: 'function',
        sourceLocation: 'L1',
        community: null,
        inDegree: 0,
        outDegree: 0,
        normalizedSize: 0,
      },
    ],
    inDegree: 1,
    outDegree: 1,
    totalDegree: 2,
    normalizedSize: 0.5,
    isOrphan: false,
  };
}

function makeGraph(
  files: readonly string[],
  builtAt = '2026-12-10T10:00:00.000Z',
): ProjectedGraph {
  const pins = files.map(makePin);
  return {
    directed: true,
    builtAt,
    builtAtCommit: 'aaa1111',
    rails: [
      {
        id: 'src',
        label: 'src',
        sections: [{ id: '(root)', label: '', pins }],
        fileCount: pins.length,
        symbolCount: pins.length,
        orphanCount: 0,
      },
    ],
    edges: [],
    symbolEdges: [],
    communities: [],
    stats: {
      totalNodes: pins.length * 2,
      fileCount: pins.length,
      symbolCount: pins.length,
      edgeCount: 0,
      symbolEdgeCount: 0,
      orphanCount: 0,
      communityCount: 0,
      railCount: 1,
    },
  };
}

describe('communities.json persistence and validation', () => {
  test('slugifies ids and normalizes hex colors cleanly', () => {
    expect(slugifySchemeId('MVC (Model-View-Controller)')).toBe('mvc-model-view-controller');
    expect(slugifySchemeId('__proto__')).toBe('custom-scheme');
    expect(normalizeHexColor('#f0a', 0)).toBe('#FF00AA');
    expect(normalizeHexColor('#4e79a7', 0)).toBe('#4E79A7');
    expect(normalizeHexColor('not-hex', 1)).toBe('#F28E2B');
  });

  test('saves, updates in place, reports unknown paths, and deletes atomically', () => {
    const path = tempCommunitiesPath();
    const snapshot = {
      sourceCommit: 'abc1234',
      sourceIndexedAt: '2026-12-10T10:00:00.000Z',
      sourceFiles: ['src/model.ts', 'src/view.tsx', 'src/ctrl.ts', 'src/extra.ts'],
    };

    const created = saveCustomCommunityScheme(
      path,
      {
        name: 'MVC Layers',
        prompt: 'Sort files into Model, View, Controller communities.',
        communities: [
          { key: 'model', label: 'Model', color: '#4E79A7' },
          { label: 'View', color: '#59a14f' }, // key auto-derived from label
          { key: 'controller', label: 'Controller' }, // color auto-assigned
        ],
        assignments: {
          './src/model.ts': 'model',
          'src\\view.tsx': 'View', // alias matched case-insensitively
          'src/ctrl.ts': 'controller',
          'src/typo.ts': 'model', // not in indexed graph -> reported in unknownPaths
        },
      },
      snapshot,
    );

    expect(created.created).toBe(true);
    expect(created.scheme.id).toBe('mvc-layers');
    expect(created.unknownPaths).toEqual(['src/typo.ts']);
    expect(created.unassignedCount).toBe(1);
    expect(created.countsByCommunity.map((c) => [c.key, c.fileCount])).toEqual([
      ['model', 1],
      ['view', 1],
      ['controller', 1],
    ]);
    expect(created.scheme.assignments).toEqual({
      'src/model.ts': 'model',
      'src/view.tsx': 'view',
      'src/ctrl.ts': 'controller',
    });

    // Update in place omitting prompt -> preserves original prompt & createdAt.
    const updated = saveCustomCommunityScheme(
      path,
      {
        id: 'mvc-layers',
        name: 'MVC Layers',
        communities: created.scheme.communities,
        assignments: {
          'src/model.ts': 'model',
          'src/view.tsx': 'view',
          'src/ctrl.ts': 'controller',
          'src/extra.ts': 'model',
        },
      },
      snapshot,
    );

    expect(updated.created).toBe(false);
    expect(updated.scheme.prompt).toBe('Sort files into Model, View, Controller communities.');
    expect(updated.scheme.createdAt).toBe(created.scheme.createdAt);
    expect(updated.unassignedCount).toBe(0);
    expect(readCommunitySchemes(path)).toHaveLength(1);

    // No temp files left behind.
    const files = readdirSync(join(path, '..'));
    expect(files.some((f) => f.endsWith('.tmp'))).toBe(false);

    // Delete accepts either bare id or `custom:<id>`.
    const removal = deleteCustomCommunityScheme(path, 'custom:mvc-layers');
    expect(removal.deleted).toBe(true);
    expect(removal.schemes).toEqual([]);
    expect(readCommunitySchemes(path)).toEqual([]);
  });

  test('validates required fields and falls back to empty on corrupt files', () => {
    const path = tempCommunitiesPath();
    const snapshot = {
      sourceCommit: null,
      sourceIndexedAt: null,
      sourceFiles: ['src/a.ts'],
    };

    expect(() =>
      saveCustomCommunityScheme(
        path,
        {
          name: 'Missing Prompt',
          communities: [{ label: 'One' }],
          assignments: { 'src/a.ts': 'one' },
        },
        snapshot,
      ),
    ).toThrow(/prompt/i);

    expect(() =>
      saveCustomCommunityScheme(
        path,
        {
          name: 'Bad Assignment Key',
          prompt: 'Sort files',
          communities: [{ key: 'one', label: 'One' }],
          assignments: { 'src/a.ts': 'nonexistent' },
        },
        snapshot,
      ),
    ).toThrow(/unknown community key/i);

    // Corrupt JSON on disk falls back safely.
    saveCustomCommunityScheme(
      path,
      {
        name: 'Valid',
        prompt: 'Sort files',
        communities: [{ key: 'one', label: 'One' }],
        assignments: { 'src/a.ts': 'one' },
      },
      snapshot,
    );
    writeFileSync(path, '{bad json', 'utf-8');
    expect(readCommunitySchemes(path)).toEqual([]);
  });
});

describe('custom lens evaluation, staleness, and refresh prompt', () => {
  const baseScheme: CustomCommunityScheme = {
    id: 'mvc',
    name: 'MVC',
    prompt: 'Sort all files into Model, View, Controller communities.',
    description: 'Architectural MVC split',
    communities: [
      { key: 'model', label: 'Model', color: '#4E79A7' },
      { key: 'view', label: 'View', color: '#59A14F' },
      { key: 'controller', label: 'Controller', color: '#F28E2B' },
    ],
    assignments: {
      'src/model.ts': 'model',
      'src/view.tsx': 'view',
      'src/ctrl.ts': 'controller',
    },
    sourceCommit: 'aaa1111',
    sourceIndexedAt: '2026-12-10T10:00:00.000Z',
    sourceFiles: ['src/ctrl.ts', 'src/model.ts', 'src/view.tsx'],
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
  };

  test('evaluates custom scheme onto ProjectedGraph and exposes Unassigned files', () => {
    const graph = makeGraph(['src/model.ts', 'src/view.tsx', 'src/ctrl.ts', 'src/new.ts']);
    const evaluated = evaluateCommunityLens(
      graph,
      { lensId: 'custom:mvc' },
      null,
      [baseScheme],
    );

    expect(evaluated.lensId).toBe('custom:mvc');
    expect(evaluated.label).toBe('MVC');
    expect(evaluated.communities.map((c) => [c.label, c.fileCount])).toEqual([
      ['Model', 1],
      ['View', 1],
      ['Controller', 1],
    ]);
    expect(evaluated.pinCommunity.get('src/new.ts')).toBeNull();
    expect(evaluated.unclusteredCount).toBe(1);
    expect(evaluated.showUnclusteredInLegend).toBe(true);
    expect(evaluated.unclusteredLabel).toBe('Unassigned');

    const legend = buildLegendItems(evaluated);
    expect(legend.map((i) => [i.label, i.dashed, i.visibleCount])).toEqual([
      ['Model', false, 1],
      ['View', false, 1],
      ['Controller', false, 1],
      ['Unassigned', true, 1],
    ]);

    const projected = applyCommunityLensToGraph(graph, evaluated);
    const modelPin = projected.rails[0]!.sections[0]!.pins[0]!;
    expect(modelPin.communityColor).toBe('#4E79A7');
    expect(modelPin.symbols[0]!.community).toBe(0);
  });

  test('detects fresh vs stale schemes across new files, removed files, commits, and re-indexing', () => {
    const freshGraph = makeGraph(
      ['src/ctrl.ts', 'src/model.ts', 'src/view.tsx'],
      '2026-12-10T10:00:00.000Z',
    );
    const fresh = computeCustomSchemeStaleness(baseScheme, freshGraph, 'aaa1111');
    expect(fresh.isStale).toBe(false);
    expect(fresh.reason).toBeNull();

    // New + removed file + newer commit
    const driftedGraph = makeGraph(
      ['src/model.ts', 'src/view.tsx', 'src/added1.ts', 'src/added2.ts'],
      '2026-12-10T11:00:00.000Z',
    );
    const drifted = computeCustomSchemeStaleness(baseScheme, driftedGraph, 'bbb2222');
    expect(drifted.isStale).toBe(true);
    expect(drifted.newFiles).toEqual(['src/added1.ts', 'src/added2.ts']);
    expect(drifted.removedFiles).toEqual(['src/ctrl.ts']);
    expect(drifted.commitChanged).toBe(true);
    expect(drifted.reason).toBe('2 new files · 1 removed');

    // Only working-tree re-index without new commits or file list changes
    const reindexedGraph = makeGraph(
      ['src/ctrl.ts', 'src/model.ts', 'src/view.tsx'],
      '2026-12-10T10:30:00.000Z',
    );
    const reindexed = computeCustomSchemeStaleness(baseScheme, reindexedGraph, 'aaa1111');
    expect(reindexed.isStale).toBe(true);
    expect(reindexed.indexChanged).toBe(true);
    expect(reindexed.reason).toBe('index updated');

    const prompt = buildRefreshSchemePrompt(baseScheme, drifted);
    expect(prompt).toContain('id: "mvc"');
    expect(prompt).toContain(baseScheme.prompt);
    expect(prompt).toContain('src/added1.ts, src/added2.ts');
    expect(prompt).toContain('src/ctrl.ts');
    expect(prompt).toContain('breadboard_save_community_scheme');
  });
});
