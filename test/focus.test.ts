import { describe, expect, test } from 'bun:test';
import {
  createFocusSession,
  defaultFocusInspect,
  filterRailsForFocus,
  focusedVisiblePinIds,
  focusProtectedContainers,
  focusTargetLabel,
  isFocusSeed,
  isSingleFocusSeed,
  popValidFocusHistory,
  pruneFocusSession,
  pushFocusHistory,
  resolveVisibleFocusInspect,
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

describe('focus v2 history, container protection, and inspect fallback', () => {
  test('isSingleFocusSeed distinguishes sole seed from multi-seed and non-seeds', () => {
    const single = createFocusSession('symbols', ['fn.get_props'], 'fn.get_props');
    const multi = createFocusSession(
      'symbols',
      ['fn.get_props', 'ops.OpenOutputDir.execute'],
      'fn.get_props',
    );
    expect(isSingleFocusSeed(single, 'symbol', 'fn.get_props')).toBe(true);
    expect(isSingleFocusSeed(single, 'symbol', 'ops.OpenOutputDir.execute')).toBe(false);
    expect(isSingleFocusSeed(single, 'file', 'fn.get_props')).toBe(false);
    expect(isSingleFocusSeed(multi, 'symbol', 'fn.get_props')).toBe(false);
  });

  test('pushFocusHistory deduplicates consecutive entries and bounds history size', () => {
    const a = createFocusSession('files', ['a.py'], 'a.py')!;
    const b = createFocusSession('files', ['b.py'], 'b.py')!;
    const c = createFocusSession('files', ['c.py'], 'c.py')!;

    let history = pushFocusHistory([], a, 2);
    expect(history).toEqual([a]);
    // Duplicate push is a no-op
    expect(pushFocusHistory(history, a, 2)).toBe(history);

    history = pushFocusHistory(history, b, 2);
    expect(history).toEqual([a, b]);
    // Cap drops oldest
    history = pushFocusHistory(history, c, 2);
    expect(history).toEqual([b, c]);
  });

  test('popValidFocusHistory skips vanished sessions and restores the most recent valid entry', () => {
    const a = createFocusSession('symbols', ['fn.get_props'], 'fn.get_props')!;
    const vanished = createFocusSession('symbols', ['deleted.sym'], 'deleted.sym')!;
    const history = [a, vanished];

    const popped = popValidFocusHistory(
      history,
      () => true,
      (id) => id === 'fn.get_props',
    );
    expect(popped).toEqual({ session: a, history: [] });

    expect(popValidFocusHistory(history, () => false, () => false)).toBeNull();
  });

  test('focusProtectedContainers protects only seed ancestors, never file seeds or owner seeds themselves', () => {
    const graph = buildTestGraph();
    const symbolsById = new Map<string, { pin: BreadboardPin; symbol: BreadboardSymbol }>();
    for (const rail of graph.rails) {
      for (const section of rail.sections) {
        for (const pin of section.pins) {
          for (const symbol of pin.symbols) symbolsById.set(symbol.id, { pin, symbol });
        }
      }
    }

    // File focus: collapsing the file keeps the file pin visible, so nothing is protected.
    const fileProtected = focusProtectedContainers(
      createFocusSession('files', ['nftgen/ops.py'], 'nftgen/ops.py'),
      symbolsById,
    );
    expect(fileProtected.pinIds).toEqual(new Set());
    expect(fileProtected.ownerSymbolIds).toEqual(new Set());

    // Owner symbol focus: protects its parent file, but NOT the owner symbol itself.
    const ownerProtected = focusProtectedContainers(
      createFocusSession('symbols', ['ops.OpenOutputDir'], 'ops.OpenOutputDir'),
      symbolsById,
    );
    expect(ownerProtected.pinIds).toEqual(new Set(['nftgen/ops.py']));
    expect(ownerProtected.ownerSymbolIds).toEqual(new Set());

    // Member symbol focus: protects both its parent file and its owning class.
    const memberProtected = focusProtectedContainers(
      createFocusSession('symbols', ['ops.OpenOutputDir.execute'], 'ops.OpenOutputDir.execute'),
      symbolsById,
    );
    expect(memberProtected.pinIds).toEqual(new Set(['nftgen/ops.py']));
    expect(memberProtected.ownerSymbolIds).toEqual(new Set(['ops.OpenOutputDir']));
  });

  test('resolveVisibleFocusInspect falls back to visible owner, parent file, or focus seed after collapse', () => {
    const graph = buildTestGraph();
    const symbolsById = new Map<string, { pin: BreadboardPin; symbol: BreadboardSymbol }>();
    for (const rail of graph.rails) {
      for (const section of rail.sections) {
        for (const pin of section.pins) {
          for (const symbol of pin.symbols) symbolsById.set(symbol.id, { pin, symbol });
        }
      }
    }
    const seed = createFocusSession('symbols', ['fn.get_props'], 'fn.get_props')!;

    // When OpenOutputDir is collapsed inside expanded ops.py, inspecting execute falls back to OpenOutputDir.
    const collapsedOwnerRails = buildRailViews(graph, {
      ...emptyGraphUiState(),
      nodeStates: {
        'nftgen/functions.py': 'expanded',
        'nftgen/ops.py': 'expanded',
      },
    });
    expect(
      resolveVisibleFocusInspect(
        seed,
        { kind: 'symbol', id: 'ops.OpenOutputDir.execute' },
        collapsedOwnerRails,
        symbolsById,
      ),
    ).toEqual({ kind: 'symbol', id: 'ops.OpenOutputDir' });

    // When ops.py itself is collapsed, inspecting execute falls back to ops.py.
    const collapsedFileRails = buildRailViews(graph, {
      ...emptyGraphUiState(),
      nodeStates: { 'nftgen/functions.py': 'expanded' },
    });
    expect(
      resolveVisibleFocusInspect(
        seed,
        { kind: 'symbol', id: 'ops.OpenOutputDir.execute' },
        collapsedFileRails,
        symbolsById,
      ),
    ).toEqual({ kind: 'file', id: 'nftgen/ops.py' });

    // When even the inspected file is not in displayedRails, falls back to the focus seed.
    const onlyFunctionsRails = filterRailsForFocus({
      rails: collapsedFileRails,
      mode: 'symbols',
      visiblePinIds: new Set(['nftgen/functions.py']),
      visibleSymbolIds: new Set(['fn.get_props']),
      hiddenAnchorCounts: new Map(),
    }).rails;
    expect(
      resolveVisibleFocusInspect(
        seed,
        { kind: 'symbol', id: 'ops.OpenOutputDir.execute' },
        onlyFunctionsRails,
        symbolsById,
      ),
    ).toEqual({ kind: 'symbol', id: 'fn.get_props' });
  });
});
