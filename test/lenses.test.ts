import { describe, expect, test } from 'bun:test';
import {
  applyCommunityLensToGraph,
  buildLegendItems,
  evaluateCommunityLens,
  formatRecencyAge,
  formatRecencyBandLabel,
  listCommunityLenses,
  RECENCY_UNCOMMITTED_COLOR,
  recencyBandColors,
  resolvePinCommunityLabel,
  UNCLUSTERED_COLOR,
  withLensPreference,
} from '../src/shared/lenses.js';
import {
  emptyGraphUiState,
  type BreadboardEdge,
  type BreadboardPin,
  type ProjectedGraph,
  type WorkspaceGitRecencyResponse,
} from '../src/shared/types.js';

function makePin(
  id: string,
  opts: {
    inDegree?: number;
    outDegree?: number;
    symbolCount?: number;
  } = {},
): BreadboardPin {
  const inDegree = opts.inDegree ?? 0;
  const outDegree = opts.outDegree ?? 0;
  const totalDegree = inDegree + outDegree;
  const slash = id.lastIndexOf('/');
  const railId = slash >= 0 ? id.slice(0, id.indexOf('/')) : '(root)';
  const fileName = slash >= 0 ? id.slice(slash + 1) : id;
  const symbolCount = opts.symbolCount ?? 1;
  return {
    id,
    filePath: id,
    fileName,
    railId,
    sectionId: '(root)',
    community: null,
    communityColor: UNCLUSTERED_COLOR,
    symbolCount,
    symbols: Array.from({ length: symbolCount }, (_, idx) => ({
      id: `${id}::sym${idx}`,
      label: `sym${idx}`,
      kind: 'function',
      sourceLocation: `L${idx + 1}`,
      community: null,
      inDegree: 0,
      outDegree: 0,
      normalizedSize: 0,
    })),
    inDegree,
    outDegree,
    totalDegree,
    normalizedSize: 0,
    isOrphan: totalDegree === 0,
  };
}

function makeGraph(pins: readonly BreadboardPin[], edges: readonly BreadboardEdge[]): ProjectedGraph {
  return {
    directed: true,
    builtAt: '2026-12-10T00:00:00Z',
    builtAtCommit: 'abc1234',
    rails: [
      {
        id: 'src',
        label: 'src',
        sections: [{ id: '(root)', label: '', pins }],
        fileCount: pins.length,
        symbolCount: pins.reduce((sum, p) => sum + p.symbolCount, 0),
        orphanCount: pins.filter((p) => p.isOrphan).length,
      },
    ],
    edges,
    symbolEdges: [],
    communities: [],
    stats: {
      totalNodes: pins.length + pins.reduce((sum, p) => sum + p.symbolCount, 0),
      fileCount: pins.length,
      symbolCount: pins.reduce((sum, p) => sum + p.symbolCount, 0),
      edgeCount: edges.length,
      symbolEdgeCount: 0,
      orphanCount: pins.filter((p) => p.isOrphan).length,
      communityCount: 0,
      railCount: 1,
    },
  };
}

describe('listCommunityLenses', () => {
  test('marks Recency unavailable outside Git repos and appends custom schemes', () => {
    const nonGit = listCommunityLenses({ isGitRepo: false });
    expect(nonGit.map((l) => l.id)).toEqual(['coupling', 'role', 'recency', 'off']);
    const recency = nonGit.find((l) => l.id === 'recency')!;
    expect(recency.available).toBe(false);
    expect(recency.unavailableReason).toContain('Git');

    const withCustom = listCommunityLenses({
      isGitRepo: true,
      customLenses: [
        {
          id: 'custom:mvc',
          label: 'MVC',
          kind: 'custom',
          scale: 'categorical',
          description: 'Model / View / Controller',
          available: true,
        },
      ],
    });
    expect(withCustom.find((l) => l.id === 'recency')?.available).toBe(true);
    expect(withCustom.map((l) => l.id)).toEqual(['coupling', 'role', 'recency', 'off', 'custom:mvc']);
  });
});

describe('Role lens', () => {
  test('classifies Entrypoint, Hub, Connector, Leaf, and Orphan cleanly', () => {
    const pins = [
      makePin('src/entry.ts', { inDegree: 0, outDegree: 2 }),
      makePin('src/hub.ts', { inDegree: 5, outDegree: 3 }),
      makePin('src/mid1.ts', { inDegree: 1, outDegree: 1 }),
      makePin('src/mid2.ts', { inDegree: 1, outDegree: 1 }),
      makePin('src/leaf.ts', { inDegree: 2, outDegree: 0 }),
      makePin('src/orphan.ts', { inDegree: 0, outDegree: 0 }),
    ];
    const graph = makeGraph(pins, []);
    const evaluated = evaluateCommunityLens(graph, { lensId: 'role' });

    const labelOf = (id: string) => {
      const cid = evaluated.pinCommunity.get(id);
      return evaluated.communities.find((c) => c.id === cid)?.label;
    };

    expect(labelOf('src/entry.ts')).toBe('Entrypoint');
    expect(labelOf('src/hub.ts')).toBe('Hub');
    expect(labelOf('src/mid1.ts')).toBe('Connector');
    expect(labelOf('src/leaf.ts')).toBe('Leaf');
    expect(labelOf('src/orphan.ts')).toBe('Orphan');
    expect(evaluated.showUnclusteredInLegend).toBe(false);
  });

  test('omits empty role buckets from the legend', () => {
    const graph = makeGraph(
      [
        makePin('src/entry.ts', { inDegree: 0, outDegree: 1 }),
        makePin('src/leaf.ts', { inDegree: 1, outDegree: 0 }),
      ],
      [],
    );
    const evaluated = evaluateCommunityLens(graph, { lensId: 'role' });
    expect(evaluated.communities.map((c) => c.label)).toEqual(['Entrypoint', 'Leaf']);
  });
});

describe('Coupling lens (Leiden + resolution)', () => {
  test('re-clusters live with resolution and tracks unclustered orphans', () => {
    const ids = ['src/a1.ts', 'src/a2.ts', 'src/a3.ts', 'src/b1.ts', 'src/b2.ts', 'src/b3.ts', 'src/orphan.ts'];
    const pins = ids.map((id) =>
      makePin(id, {
        inDegree: id === 'src/orphan.ts' ? 0 : 2,
        outDegree: id === 'src/orphan.ts' ? 0 : 2,
      }),
    );
    const edges: BreadboardEdge[] = [
      { id: '1', source: 'src/a1.ts', target: 'src/a2.ts', weight: 4, relations: { calls: 4 } },
      { id: '2', source: 'src/a2.ts', target: 'src/a3.ts', weight: 4, relations: { calls: 4 } },
      { id: '3', source: 'src/a3.ts', target: 'src/a1.ts', weight: 4, relations: { calls: 4 } },
      { id: '4', source: 'src/b1.ts', target: 'src/b2.ts', weight: 4, relations: { calls: 4 } },
      { id: '5', source: 'src/b2.ts', target: 'src/b3.ts', weight: 4, relations: { calls: 4 } },
      { id: '6', source: 'src/b3.ts', target: 'src/b1.ts', weight: 4, relations: { calls: 4 } },
      { id: '7', source: 'src/a1.ts', target: 'src/b1.ts', weight: 1, relations: { imports: 1 } },
    ];
    const graph = makeGraph(pins, edges);

    const balanced = evaluateCommunityLens(graph, { lensId: 'coupling', couplingResolution: 1.0 });
    expect(balanced.communities).toHaveLength(2);
    expect(balanced.pinCommunity.get('src/orphan.ts')).toBeNull();
    expect(balanced.unclusteredCount).toBe(1);
    expect(balanced.showUnclusteredInLegend).toBe(true);
    expect(balanced.meta).toBe('Leiden · γ = 1.0');

    const projected = applyCommunityLensToGraph(graph, balanced);
    expect(projected.communities).toEqual(balanced.communities);
    expect(projected.stats.communityCount).toBe(2);
    const pinA1 = projected.rails[0]!.sections[0]!.pins[0]!;
    expect(pinA1.community).toBe(balanced.pinCommunity.get('src/a1.ts'));
    expect(pinA1.symbols[0]!.community).toBe(pinA1.community);
  });
});

describe('Recency lens (thermal heatmap + adaptive timeframes)', () => {
  const now = 1_760_000_000;
  const hour = 3600;
  const day = 86_400;

  test('buckets committed files into adaptive thermal bands without splitting identical timestamps', () => {
    const pins = [
      makePin('src/dirty.ts'),
      makePin('src/t1a.ts'),
      makePin('src/t1b.ts'),
      makePin('src/t2.ts'),
      makePin('src/t3.ts'),
      makePin('src/t4.ts'),
      makePin('src/unknown.ts'),
    ];
    const graph = makeGraph(pins, []);
    const recency: WorkspaceGitRecencyResponse = {
      workspacePath: '/repo',
      isGitRepo: true,
      headCommit: 'abc1234',
      fetchedAt: now,
      lastModifiedByPath: {
        'src/dirty.ts': now - 5 * day,
        'src/t1a.ts': now - 2 * hour,
        'src/t1b.ts': now - 2 * hour, // exact same commit timestamp as t1a
        'src/t2.ts': now - 2 * day,
        'src/t3.ts': now - 10 * day,
        'src/t4.ts': now - 45 * day,
      },
      dirtyPaths: ['src/dirty.ts'],
      truncated: false,
      error: null,
    };

    const evaluated = evaluateCommunityLens(
      graph,
      { lensId: 'recency', recencyBands: 4 },
      recency,
    );

    // Uncommitted + 4 committed thermal bands
    expect(evaluated.communities).toHaveLength(5);
    expect(evaluated.communities[0]!.label).toBe('Uncommitted');
    expect(evaluated.communities[0]!.color).toBe(RECENCY_UNCOMMITTED_COLOR);
    expect(evaluated.pinCommunity.get('src/dirty.ts')).toBe(0);

    // Files sharing the exact same commit timestamp stay in the same band.
    expect(evaluated.pinCommunity.get('src/t1a.ts')).toBe(evaluated.pinCommunity.get('src/t1b.ts'));
    // Thermal colors flow hottest -> coldest.
    const expectedThermal = recencyBandColors(4);
    expect(evaluated.communities.slice(1).map((c) => c.color)).toEqual([...expectedThermal]);
    // Unknown file stays unclustered under "No git history".
    expect(evaluated.pinCommunity.get('src/unknown.ts')).toBeNull();
    expect(evaluated.showUnclusteredInLegend).toBe(true);
    expect(evaluated.unclusteredLabel).toBe('No git history');

    // Requesting more bands (6) than distinct commit timestamps (4) never splits identical timestamps.
    const sixRequested = evaluateCommunityLens(
      graph,
      { lensId: 'recency', recencyBands: 6 },
      recency,
    );
    expect(sixRequested.communities).toHaveLength(5); // Uncommitted + 4 distinct timestamps
    expect(sixRequested.pinCommunity.get('src/t1a.ts')).toBe(
      sixRequested.pinCommunity.get('src/t1b.ts'),
    );

    // Requesting fewer bands (2) compresses cleanly.
    const twoRequested = evaluateCommunityLens(
      graph,
      { lensId: 'recency', recencyBands: 2 },
      recency,
    );
    expect(twoRequested.communities).toHaveLength(3); // Uncommitted + 2 thermal bands
  });

  test('formats human-readable recency ages and band labels', () => {
    expect(formatRecencyAge(25)).toBe('< 1m');
    expect(formatRecencyAge(15 * 60)).toBe('15m');
    expect(formatRecencyAge(4 * hour)).toBe('4h');
    expect(formatRecencyAge(3 * day)).toBe('3d');
    expect(formatRecencyAge(21 * day)).toBe('3w');
    expect(formatRecencyAge(90 * day)).toBe('3mo');
    expect(formatRecencyAge(548 * day)).toBe('1.5y');

    expect(formatRecencyBandLabel(10, 30, 0, 3)).toBe('< 1m');
    expect(formatRecencyBandLabel(0, 4 * hour, 0, 4)).toBe('≤ 4h');
    expect(formatRecencyBandLabel(2 * day, 8 * day, 1, 4)).toBe('2d – 8d');
    expect(formatRecencyBandLabel(3 * day, 3 * day, 2, 4)).toBe('~3d');
  });
});

describe('Off lens, Focus-scoped legend items, and sparse preference persistence', () => {
  test('Off lens clears community colors cleanly', () => {
    const graph = makeGraph([makePin('src/a.ts', { inDegree: 1, outDegree: 1 })], []);
    const evaluated = evaluateCommunityLens(graph, { lensId: 'off' });
    expect(evaluated.communities).toEqual([]);
    expect(evaluated.pinCommunity.get('src/a.ts')).toBeNull();
    expect(evaluated.pinColor.get('src/a.ts')).toBe(UNCLUSTERED_COLOR);
    expect(evaluated.showUnclusteredInLegend).toBe(false);
  });

  test('buildLegendItems scopes counts to Focus pins while retaining isolated keys', () => {
    const pins = [
      makePin('src/entry.ts', { inDegree: 0, outDegree: 1 }),
      makePin('src/leaf1.ts', { inDegree: 1, outDegree: 0 }),
      makePin('src/leaf2.ts', { inDegree: 1, outDegree: 0 }),
      makePin('src/orphan.ts', { inDegree: 0, outDegree: 0 }),
    ];
    const graph = makeGraph(pins, []);
    const evaluated = evaluateCommunityLens(graph, { lensId: 'role' });

    const scoped = buildLegendItems(evaluated, {
      visiblePinIds: new Set(['src/entry.ts', 'src/leaf1.ts']),
      isolatedKeys: new Set([4]), // Orphan (0 visible in Focus, but isolated so kept accessible)
    });
    expect(scoped.map((item) => [item.label, item.visibleCount, item.totalCount])).toEqual([
      ['Entrypoint', 1, 1],
      ['Leaf', 1, 2],
      ['Orphan', 0, 1],
    ]);
  });

  test('resolvePinCommunityLabel resolves known and unclustered labels', () => {
    const graph = makeGraph([makePin('src/a.ts', { inDegree: 0, outDegree: 1 })], []);
    const evaluated = evaluateCommunityLens(graph, { lensId: 'role' });
    const lensed = applyCommunityLensToGraph(graph, evaluated);
    const pin = lensed.rails[0]!.sections[0]!.pins[0]!;
    expect(resolvePinCommunityLabel(pin, lensed.communities)).toBe('Entrypoint');
    expect(resolvePinCommunityLabel({ community: null }, lensed.communities, 'No git history')).toBe(
      'No git history',
    );
  });

  test('withLensPreference stores lens sparsely and omits default config', () => {
    const base = emptyGraphUiState();
    expect(withLensPreference(base, { lensId: 'coupling', couplingResolution: 1.0, recencyBands: 4 })).toBe(
      base,
    );

    const custom = withLensPreference(base, {
      lensId: 'recency',
      couplingResolution: 1.4,
      recencyBands: 5,
    });
    expect(custom.lens).toEqual({
      lensId: 'recency',
      couplingResolution: 1.4,
      recencyBands: 5,
    });

    const reset = withLensPreference(custom, {
      lensId: 'coupling',
      couplingResolution: 1.0,
      recencyBands: 4,
    });
    expect(reset.lens).toBeUndefined();
  });
});
