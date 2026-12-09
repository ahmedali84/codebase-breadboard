import { describe, expect, test } from 'bun:test';
import {
  createFocusSession,
  defaultFocusInspect,
  filterRailsForFocus,
  focusedVisiblePinIds,
  focusTargetLabel,
  isFocusSeed,
  pruneFocusSession,
} from '../src/client/canvas/focus.js';
import {
  buildRailViews,
  hiddenRailAnchorId,
  hiddenSectionAnchorId,
} from '../src/client/canvas/layout.js';
import type {
  BreadboardPin,
  BreadboardRail,
  BreadboardSymbol,
  ProjectedGraph,
} from '../src/shared/types.js';
import { emptyGraphUiState } from '../src/shared/types.js';

function makeSymbol(id: string, overrides: Partial<BreadboardSymbol> = {}): BreadboardSymbol {
  return {
    id,
    label: id,
    kind: 'function',
    sourceLocation: 'L1',
    community: 0,
    inDegree: 0,
    outDegree: 0,
    normalizedSize: 0.5,
    ...overrides,
  };
}

function makePin(
  filePath: string,
  railId: string,
  sectionId: string,
  symbols: readonly BreadboardSymbol[] = [],
): BreadboardPin {
  return {
    id: filePath,
    filePath,
    fileName: filePath.slice(filePath.lastIndexOf('/') + 1),
    railId,
    sectionId,
    community: 0,
    communityColor: '#38bdf8',
    symbolCount: symbols.length,
    symbols,
    inDegree: 1,
    outDegree: 1,
    totalDegree: 2,
    normalizedSize: 0.5,
    isOrphan: false,
  };
}

function buildTestGraph(): ProjectedGraph {
  const functionsPin = makePin('nftgen/functions.py', 'nftgen', '(root)', [
    makeSymbol('fn.get_props', { label: 'get_props' }),
    makeSymbol('fn.apply_rules', { label: 'apply_rules' }),
  ]);
  const opsPin = makePin('nftgen/ops.py', 'nftgen', '(root)', [
    makeSymbol('ops.OpenOutputDir', { label: 'OpenOutputDir', kind: 'class', memberCount: 2 }),
    makeSymbol('ops.OpenOutputDir.execute', {
      label: 'execute',
      kind: 'method',
      parentId: 'ops.OpenOutputDir',
      parentLabel: 'OpenOutputDir',
    }),
    makeSymbol('ops.OpenOutputDir.poll', {
      label: 'poll',
      kind: 'method',
      parentId: 'ops.OpenOutputDir',
      parentLabel: 'OpenOutputDir',
    }),
    makeSymbol('ops.AddRule', { label: 'AddRule', kind: 'class' }),
  ]);
  const uiPin = makePin('nftgen/ui.py', 'nftgen', '(root)', []);
  const subPin = makePin('nftgen/sub/helper.py', 'nftgen', 'sub', []);
  const foldedPin = makePin('nftgen/folded/deep.py', 'nftgen', 'folded', []);
  const hiddenConnectedPin = makePin('lib/util.py', 'lib', '(root)', []);
  const hiddenUnrelatedPin = makePin('extra/unused.py', 'extra', '(root)', []);
  const unrelatedRailPin = makePin('docs/misc.py', 'docs', '(root)', []);

  const rails: readonly BreadboardRail[] = [
    {
      id: 'nftgen',
      label: 'nftgen',
      fileCount: 5,
      symbolCount: 6,
      orphanCount: 0,
      sections: [
        { id: '(root)', label: '(root)', pins: [functionsPin, opsPin, uiPin] },
        { id: 'sub', label: 'sub', pins: [subPin] },
        { id: 'folded', label: 'folded', pins: [foldedPin] },
      ],
    },
    {
      id: 'lib',
      label: 'lib',
      fileCount: 1,
      symbolCount: 0,
      orphanCount: 0,
      sections: [{ id: '(root)', label: '(root)', pins: [hiddenConnectedPin] }],
    },
    {
      id: 'extra',
      label: 'extra',
      fileCount: 1,
      symbolCount: 0,
      orphanCount: 0,
      sections: [{ id: '(root)', label: '(root)', pins: [hiddenUnrelatedPin] }],
    },
    {
      id: 'docs',
      label: 'docs',
      fileCount: 1,
      symbolCount: 0,
      orphanCount: 0,
      sections: [{ id: '(root)', label: '(root)', pins: [unrelatedRailPin] }],
    },
  ];

  return {
    directed: true,
    builtAt: '2026-12-09T00:00:00Z',
    builtAtCommit: null,
    rails,
    edges: [],
    symbolEdges: [],
    communities: [],
    stats: {
      totalNodes: 14,
      fileCount: 8,
      symbolCount: 6,
      edgeCount: 0,
      symbolEdgeCount: 0,
      orphanCount: 0,
      communityCount: 1,
      railCount: 4,
    },
  };
}

describe('focus session helpers', () => {
  test('creates, inspects, labels, and prunes focus sessions', () => {
    expect(createFocusSession('files', [], null)).toBeNull();

    const session = createFocusSession('symbols', ['fn.get_props', 'ops.OpenOutputDir.execute'], 'fn.get_props');
    expect(session).toEqual({
      mode: 'symbols',
      seedIds: ['fn.get_props', 'ops.OpenOutputDir.execute'],
      activeSeedId: 'fn.get_props',
    });
    expect(defaultFocusInspect(session!)).toEqual({ kind: 'symbol', id: 'fn.get_props' });
    expect(isFocusSeed(session, 'symbol', 'fn.get_props')).toBe(true);
    expect(isFocusSeed(session, 'file', 'fn.get_props')).toBe(false);

    const graph = buildTestGraph();
    const pinsById = new Map<string, BreadboardPin>();
    const symbolsById = new Map<string, { pin: BreadboardPin; symbol: BreadboardSymbol }>();
    for (const rail of graph.rails) {
      for (const section of rail.sections) {
        for (const pin of section.pins) {
          pinsById.set(pin.id, pin);
          for (const symbol of pin.symbols) symbolsById.set(symbol.id, { pin, symbol });
        }
      }
    }

    expect(focusTargetLabel(session!, pinsById, symbolsById)).toBe('get_props +1');

    // Pruning keeps the same reference when all seeds remain valid.
    const unchanged = pruneFocusSession(
      session!,
      () => true,
      (id) => id === 'fn.get_props' || id === 'ops.OpenOutputDir.execute',
    );
    expect(unchanged).toBe(session);

    // Pruning drops vanished seeds and promotes the remaining one to activeSeedId.
    const pruned = pruneFocusSession(
      session!,
      () => true,
      (id) => id === 'ops.OpenOutputDir.execute',
    );
    expect(pruned).toEqual({
      mode: 'symbols',
      seedIds: ['ops.OpenOutputDir.execute'],
      activeSeedId: 'ops.OpenOutputDir.execute',
    });
    expect(focusTargetLabel(pruned!, pinsById, symbolsById)).toBe('OpenOutputDir.execute');

    // Returns null when no seed survives.
    expect(pruneFocusSession(session!, () => false, () => false)).toBeNull();
  });

  test('focusedVisiblePinIds combines seeds and connected pins in file mode', () => {
    expect(focusedVisiblePinIds('files', ['a.py'], new Set(['b.py']))).toEqual(
      new Set(['a.py', 'b.py']),
    );
    expect(focusedVisiblePinIds('symbols', ['fn.a'], new Set(['a.py', 'b.py']))).toEqual(
      new Set(['a.py', 'b.py']),
    );
  });
});

describe('filterRailsForFocus', () => {
  test('hides dimmed pins, dimmed symbols, empty sections, and empty rails in symbol mode while shrinking rail columns', () => {
    const graph = buildTestGraph();
    const uiState = {
      ...emptyGraphUiState(),
      nodeStates: {
        'nftgen/functions.py': 'expanded' as const,
        'nftgen/ops.py': 'expanded' as const,
      },
      symbolStates: {
        'ops.OpenOutputDir': 'expanded' as const,
      },
      railColumns: { nftgen: 3 },
      hiddenRails: ['lib', 'extra'],
      foldedSections: { nftgen: ['folded'] },
    };
    const rails = buildRailViews(graph, uiState);

    const result = filterRailsForFocus({
      rails,
      mode: 'symbols',
      visiblePinIds: new Set(['nftgen/functions.py', 'nftgen/ops.py']),
      visibleSymbolIds: new Set(['fn.get_props', 'ops.OpenOutputDir', 'ops.OpenOutputDir.execute']),
      hiddenAnchorCounts: new Map([
        [hiddenRailAnchorId('lib'), 2],
        [hiddenSectionAnchorId('nftgen', 'folded'), 1],
      ]),
    });

    // Keeps nftgen and the hidden rail `lib` (has wires), drops `extra` (no wires) and `docs` (all dimmed).
    expect(result.rails.map((rail) => rail.id)).toEqual(['nftgen', 'lib']);
    expect(result.visibleFileCount).toBe(2);
    expect(result.hiddenAnchorCount).toBe(2);

    const nftgen = result.rails[0]!;
    // Shrunk from 3 columns down to 2 because only 2 visible pins remain in (root).
    expect(nftgen.columns).toBe(2);
    // Keeps (root) and folded (has wire count 1), drops `sub` (all dimmed).
    expect(nftgen.sections.map((section) => section.id)).toEqual(['(root)', 'folded']);

    const rootPins = nftgen.sections[0]!.pins;
    expect(rootPins.map((entry) => entry.pin.id)).toEqual([
      'nftgen/functions.py',
      'nftgen/ops.py',
    ]);
    expect(rootPins[0]!.symbols.map((symbol) => symbol.id)).toEqual(['fn.get_props']);
    expect(rootPins[1]!.symbols.map((symbol) => symbol.id)).toEqual([
      'ops.OpenOutputDir',
      'ops.OpenOutputDir.execute',
    ]);
    expect(rootPins[1]!.expandedSymbolIds).toEqual(new Set(['ops.OpenOutputDir']));
  });

  test('preserves all visible symbols inside focused expanded files in file focus mode', () => {
    const graph = buildTestGraph();
    const uiState = {
      ...emptyGraphUiState(),
      nodeStates: { 'nftgen/functions.py': 'expanded' as const },
      railColumns: { nftgen: 3 },
    };
    const rails = buildRailViews(graph, uiState);

    const result = filterRailsForFocus({
      rails,
      mode: 'files',
      visiblePinIds: new Set(['nftgen/functions.py']),
      visibleSymbolIds: new Set(),
      hiddenAnchorCounts: new Map(),
    });

    expect(result.rails.map((rail) => rail.id)).toEqual(['nftgen']);
    expect(result.rails[0]!.columns).toBe(1);
    expect(result.visibleFileCount).toBe(1);
    expect(result.hiddenAnchorCount).toBe(0);
    expect(result.rails[0]!.sections[0]!.pins[0]!.symbols.map((symbol) => symbol.id)).toEqual([
      'fn.get_props',
      'fn.apply_rules',
    ]);
  });
});
