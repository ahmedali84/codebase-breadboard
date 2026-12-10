import { describe, expect, test } from 'bun:test';
import {
  buildRailViews,
  MAX_VISIBLE_SYMBOLS,
  renderedSymbolIds,
  setRailHidden,
  setSectionFolded,
  withNodeState,
  withSymbolState,
} from '../src/client/canvas/layout.js';
import { createFocusSession, focusedVisiblePinIds } from '../src/client/canvas/focus.js';
import { connectedPinIds } from '../src/client/canvas/model.js';
import {
  applySearchPeek,
  buildCanvasSearchHighlights,
  fileMatchId,
  focusedSliceSymbolIds,
  highlightRanges,
  isProgrammaticEscapeBlur,
  matchText,
  parseSearchQuery,
  promotePinReveal,
  promoteSearchReveal,
  promoteSymbolReveal,
  railMatchId,
  searchGraph,
  searchSectionKey,
  sectionMatchId,
  stepSearchIndex,
  symbolKindBadge,
  symbolMatchId,
} from '../src/client/canvas/search.js';
import type {
  BreadboardPin,
  BreadboardRail,
  BreadboardSymbol,
  BreadboardSymbolEdge,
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

function buildSearchTestGraph(): ProjectedGraph {
  const railCanvasPin = makePin('src/client/canvas/RailCanvas.tsx', 'src', 'client/canvas', [
    makeSymbol('sym:RailCanvas', { label: 'RailCanvas', kind: 'function' }),
    makeSymbol('sym:renderPin', { label: 'renderPin', kind: 'function' }),
  ]);
  const focusPin = makePin('src/client/canvas/focus.ts', 'src', 'client/canvas', [
    makeSymbol('sym:pruneFocusSession', { label: 'pruneFocusSession', kind: 'function' }),
    makeSymbol('sym:FocusSession', { label: 'FocusSession', kind: 'interface' }),
  ]);
  const tabPin = makePin('src/client/BreadboardTab.tsx', 'src', 'client', [
    makeSymbol('sym:BreadboardTab', { label: 'BreadboardTab', kind: 'function' }),
  ]);
  const opsPin = makePin('lib/ops.py', 'lib', '(root)', [
    makeSymbol('sym:OpenOutputDir', { label: 'OpenOutputDir', kind: 'class', memberCount: 2 }),
    makeSymbol('sym:OpenOutputDir.execute', {
      label: 'execute',
      kind: 'method',
      parentId: 'sym:OpenOutputDir',
      parentLabel: 'OpenOutputDir',
    }),
    makeSymbol('sym:OpenOutputDir.poll', {
      label: 'poll',
      kind: 'method',
      parentId: 'sym:OpenOutputDir',
      parentLabel: 'OpenOutputDir',
    }),
    makeSymbol('sym:AddRule', { label: 'AddRule', kind: 'class' }),
  ]);
  const rootPin = makePin('index.ts', '(root)', '(root)', [
    makeSymbol('sym:HTMLParser', { label: 'HTMLParser', kind: 'class' }),
  ]);

  const rails: readonly BreadboardRail[] = [
    {
      id: '(root)',
      label: '(root)',
      fileCount: 1,
      symbolCount: 1,
      orphanCount: 0,
      sections: [{ id: '(root)', label: '(root)', pins: [rootPin] }],
    },
    {
      id: 'src',
      label: 'src',
      fileCount: 3,
      symbolCount: 5,
      orphanCount: 0,
      sections: [
        { id: 'client', label: 'client', pins: [tabPin] },
        { id: 'client/canvas', label: 'client/canvas', pins: [railCanvasPin, focusPin] },
      ],
    },
    {
      id: 'lib',
      label: 'lib',
      fileCount: 1,
      symbolCount: 4,
      orphanCount: 0,
      sections: [{ id: '(root)', label: '(root)', pins: [opsPin] }],
    },
  ];

  const symbolEdges: readonly BreadboardSymbolEdge[] = [
    {
      id: 'se1',
      source: 'sym:BreadboardTab',
      target: 'sym:OpenOutputDir.execute',
      relation: 'CALLS',
      confidence: 'EXTRACTED',
      weight: 1,
    },
  ];

  return {
    directed: true,
    builtAt: '2026-12-09T00:00:00Z',
    builtAtCommit: null,
    rails,
    edges: [
      {
        id: 'e1',
        source: 'src/client/BreadboardTab.tsx',
        target: 'src/client/canvas/RailCanvas.tsx',
        weight: 1,
        relations: { IMPORTS: 1 },
      },
      {
        id: 'e2',
        source: 'src/client/BreadboardTab.tsx',
        target: 'lib/ops.py',
        weight: 1,
        relations: { CALLS: 1 },
      },
    ],
    symbolEdges,
    communities: [],
    stats: {
      totalNodes: 15,
      fileCount: 5,
      symbolCount: 10,
      edgeCount: 2,
      symbolEdgeCount: 1,
      orphanCount: 0,
      communityCount: 1,
      railCount: 3,
    },
  };
}

function symbolsIndex(graph: ProjectedGraph) {
  const map = new Map<string, { pin: BreadboardPin; symbol: BreadboardSymbol }>();
  for (const rail of graph.rails) {
    for (const section of rail.sections) {
      for (const pin of section.pins) {
        for (const symbol of pin.symbols) map.set(symbol.id, { pin, symbol });
      }
    }
  }
  return map;
}

describe('parseSearchQuery', () => {
  test('treats leading @ as a symbol filter shortcut when filter is all', () => {
    const parsed = parseSearchQuery('  @pruneFocus  ', 'all');
    expect(parsed.effectiveFilter).toBe('symbol');
    expect(parsed.prefixSymbolFilter).toBe(true);
    expect(parsed.needle).toBe('pruneFocus');
    expect(parsed.tokens).toEqual(['pruneFocus']);
  });

  test('returns empty tokens for bare @', () => {
    const parsed = parseSearchQuery('@', 'all');
    expect(parsed.effectiveFilter).toBe('symbol');
    expect(parsed.tokens).toEqual([]);
  });

  test('respects explicit filter chip over @ prefix', () => {
    const parsed = parseSearchQuery('@types', 'file');
    expect(parsed.effectiveFilter).toBe('file');
    expect(parsed.prefixSymbolFilter).toBe(false);
    expect(parsed.needle).toBe('@types');
  });
});

describe('matchText & highlightRanges', () => {
  test('ranks exact > prefix > word boundary > mid-word > smart fuzzy', () => {
    const exact = matchText('focus', 'focus')!;
    const prefix = matchText('focus.ts', 'focus')!;
    const boundary = matchText('pruneFocusSession', 'focus')!;
    const midWord = matchText('unfocused', 'focus')!;
    const fuzzy = matchText('FastOpenCanvasUserSession', 'focus')!;

    expect(exact.score).toBeGreaterThan(prefix.score);
    expect(prefix.score).toBeGreaterThan(boundary.score);
    expect(boundary.score).toBeGreaterThan(midWord.score);
    expect(midWord.score).toBeGreaterThan(fuzzy.score);
  });

  test('supports camelCase, acronym, and path subsequence queries', () => {
    const rcv = matchText('RailCanvas.tsx', 'rc');
    expect(rcv).not.toBeNull();
    expect(rcv!.ranges).toEqual([
      { start: 0, end: 1 },
      { start: 4, end: 5 },
    ]);

    const pfs = matchText('pruneFocusSession', 'pfs');
    expect(pfs).not.toBeNull();
    expect(pfs!.ranges).toEqual([
      { start: 0, end: 1 },
      { start: 5, end: 6 },
      { start: 10, end: 11 },
    ]);

    const acronym = matchText('HTMLParser', 'hp');
    expect(acronym).not.toBeNull();
    expect(acronym!.ranges).toEqual([
      { start: 0, end: 1 },
      { start: 4, end: 5 },
    ]);

    const pathHit = matchText('src/client/canvas', 'cl/can');
    expect(pathHit).not.toBeNull();
  });

  test('rejects noisy scattered subsequences with no boundary anchor', () => {
    expect(matchText('zzzzazzzzbzzzzczzzz', 'abc')).toBeNull();
  });

  test('merges multi-token highlight ranges cleanly', () => {
    const ranges = highlightRanges('RailCanvas.tsx', 'rail tsx');
    expect(ranges).toEqual([
      { start: 0, end: 4 },
      { start: 11, end: 14 },
    ]);
  });
});

describe('searchGraph', () => {
  test('matches folders, files, and symbols with accurate per-kind counts', () => {
    const graph = buildSearchTestGraph();
    const res = searchGraph({
      graph,
      uiState: emptyGraphUiState(),
      query: 'canvas',
    });

    // Should match folder src/client/canvas, file RailCanvas.tsx, and symbol RailCanvas
    const ids = res.matches.map((m) => m.id);
    expect(ids).toContain(sectionMatchId('src', 'client/canvas'));
    expect(ids).toContain(fileMatchId('src/client/canvas/RailCanvas.tsx'));
    expect(ids).toContain(symbolMatchId('sym:RailCanvas'));
    expect(res.counts.folder).toBe(1);
    expect(res.counts.file).toBeGreaterThanOrEqual(2);
    expect(res.counts.symbol).toBe(1);
    expect(res.counts.all).toBe(res.counts.folder + res.counts.file + res.counts.symbol);
  });

  test('single-token filename query does not flood with unrelated symbols inside that file', () => {
    const graph = buildSearchTestGraph();
    const res = searchGraph({
      graph,
      uiState: emptyGraphUiState(),
      query: 'ops',
    });

    expect(res.matches.some((m) => m.id === fileMatchId('lib/ops.py'))).toBe(true);
    expect(res.matches.some((m) => m.id === symbolMatchId('sym:AddRule'))).toBe(false);
    expect(res.matches.some((m) => m.id === symbolMatchId('sym:OpenOutputDir.execute'))).toBe(false);
  });

  test('multi-token query combines file context and symbol name', () => {
    const graph = buildSearchTestGraph();
    const res = searchGraph({
      graph,
      uiState: emptyGraphUiState(),
      query: 'ops exec',
    });

    expect(res.matches[0]?.id).toBe(symbolMatchId('sym:OpenOutputDir.execute'));
  });

  test('qualified Owner.member matching works for single token queries', () => {
    const graph = buildSearchTestGraph();
    const res = searchGraph({
      graph,
      uiState: emptyGraphUiState(),
      query: 'Open.exec',
    });

    expect(res.matches[0]?.id).toBe(symbolMatchId('sym:OpenOutputDir.execute'));
  });

  test('filters by kind while retaining total counts across all kinds', () => {
    const graph = buildSearchTestGraph();
    const res = searchGraph({
      graph,
      uiState: emptyGraphUiState(),
      query: '@canvas',
    });

    expect(res.effectiveFilter).toBe('symbol');
    expect(res.matches.every((m) => m.kind === 'symbol')).toBe(true);
    expect(res.matches.map((m) => m.id)).toEqual([symbolMatchId('sym:RailCanvas')]);
    expect(res.counts.folder).toBe(1);
    expect(res.counts.symbol).toBe(1);
  });

  test('accurately marks hidden state for hidden rails, folded sections, and collapsed files/classes', () => {
    const graph = buildSearchTestGraph();
    let ui = emptyGraphUiState();
    ui = setRailHidden(ui, 'lib', true);
    ui = setSectionFolded(ui, 'src', 'client/canvas', true);

    const hiddenRailFile = searchGraph({ graph, uiState: ui, query: 'ops.py' });
    expect(hiddenRailFile.matches[0]?.hidden).toBe(true);

    const foldedSectionFile = searchGraph({ graph, uiState: ui, query: 'focus.ts' });
    expect(foldedSectionFile.matches[0]?.hidden).toBe(true);

    const collapsedFileSym = searchGraph({ graph, uiState: ui, query: 'BreadboardTab' });
    const pinHit = collapsedFileSym.matches.find((m) => m.kind === 'file');
    const symHit = collapsedFileSym.matches.find((m) => m.kind === 'symbol');
    expect(pinHit?.hidden).toBe(false);
    expect(symHit?.hidden).toBe(true);

    // Expanding the file makes top-level symbols visible, while nested methods stay hidden until owner expands.
    let expandedLib = setRailHidden(ui, 'lib', false);
    expandedLib = withNodeState(expandedLib, 'lib/ops.py', 'expanded');
    const memberRes = searchGraph({ graph, uiState: expandedLib, query: 'execute' });
    expect(memberRes.matches[0]?.hidden).toBe(true);

    const expandedOwner = withSymbolState(expandedLib, 'sym:OpenOutputDir', 'expanded');
    const visibleMemberRes = searchGraph({ graph, uiState: expandedOwner, query: 'execute' });
    expect(visibleMemberRes.matches[0]?.hidden).toBe(false);
  });

  test('truncates at maxResults while reporting totalMatches', () => {
    const graph = buildSearchTestGraph();
    const res = searchGraph({
      graph,
      uiState: emptyGraphUiState(),
      query: 's',
      maxResults: 2,
    });

    expect(res.matches.length).toBe(2);
    expect(res.truncated).toBe(true);
    expect(res.totalMatches).toBeGreaterThan(2);
  });
});

describe('Focus mode scoping', () => {
  test('file-mode Focus scopes results and counts outsideFocusCount', () => {
    const graph = buildSearchTestGraph();
    const focus = createFocusSession('files', ['src/client/BreadboardTab.tsx'], 'src/client/BreadboardTab.tsx')!;
    const connected = connectedPinIds(graph.edges, focus.seedIds);
    const allowedPinIds = focusedVisiblePinIds('files', focus.seedIds, connected);

    const res = searchGraph({
      graph,
      uiState: emptyGraphUiState(),
      query: 'ts',
      scope: { allowedPinIds, allowedSymbolIds: null },
    });

    // index.ts is not connected to BreadboardTab.tsx so it should be outside Focus.
    expect(res.matches.some((m) => m.id === fileMatchId('index.ts'))).toBe(false);
    expect(res.matches.some((m) => m.id === fileMatchId('src/client/BreadboardTab.tsx'))).toBe(true);
    expect(res.outsideFocusCount).toBeGreaterThan(0);
  });

  test('symbol-mode Focus includes connected symbols in collapsed files and excludes unrelated ones', () => {
    const graph = buildSearchTestGraph();
    const symMap = symbolsIndex(graph);
    const focus = createFocusSession('symbols', ['sym:BreadboardTab'], 'sym:BreadboardTab')!;
    const allowedSymbolIds = focusedSliceSymbolIds(graph, focus, symMap)!;
    const allowedPinIds = new Set<string>();
    for (const id of allowedSymbolIds) {
      const entry = symMap.get(id);
      if (entry) allowedPinIds.add(entry.pin.id);
    }

    // Connected method OpenOutputDir.execute IS in scope even though lib/ops.py is collapsed.
    const execRes = searchGraph({
      graph,
      uiState: emptyGraphUiState(),
      query: 'execute',
      scope: { allowedPinIds, allowedSymbolIds },
    });
    expect(execRes.matches.map((m) => m.id)).toEqual([symbolMatchId('sym:OpenOutputDir.execute')]);
    expect(execRes.outsideFocusCount).toBe(0);

    // Unrelated AddRule in the same file lib/ops.py is excluded and counted as outside Focus.
    const addRuleRes = searchGraph({
      graph,
      uiState: emptyGraphUiState(),
      query: 'AddRule',
      scope: { allowedPinIds, allowedSymbolIds },
    });
    expect(addRuleRes.matches).toEqual([]);
    expect(addRuleRes.outsideFocusCount).toBe(1);
  });
});

describe('ephemeral peek, promote, and symbol cap bypass', () => {
  test('applySearchPeek temporarily opens nested hidden containers without mutating uiState', () => {
    const graph = buildSearchTestGraph();
    let ui = emptyGraphUiState();
    ui = setRailHidden(ui, 'lib', true);

    const res = searchGraph({ graph, uiState: ui, query: 'execute' });
    const match = res.matches[0]!;
    expect(match.kind).toBe('symbol');

    const { state: peekedState, peek } = applySearchPeek(ui, match);
    // Persisted uiState stays untouched.
    expect(ui.hiddenRails).toEqual(['lib']);
    expect(ui.nodeStates['lib/ops.py']).toBeUndefined();
    expect(ui.symbolStates['sym:OpenOutputDir']).toBeUndefined();

    // Effective state reveals rail -> file -> owner class.
    expect(peekedState.hiddenRails).toEqual([]);
    expect(peekedState.nodeStates['lib/ops.py']).toBe('expanded');
    expect(peekedState.symbolStates['sym:OpenOutputDir']).toBe('expanded');

    // Peek metadata marks only what was actually hidden/collapsed.
    expect(peek.railId).toBe('lib');
    expect(peek.pinId).toBe('lib/ops.py');
    expect(peek.ownerSymbolIds.has('sym:OpenOutputDir')).toBe(true);
    expect(peek.targetSymbolId).toBe('sym:OpenOutputDir.execute');

    // Clearing peek restores original reference cleanly.
    const cleared = applySearchPeek(ui, null);
    expect(cleared.state).toBe(ui);
  });

  test('promote helpers persist the minimal reveals for deliberate selections', () => {
    const graph = buildSearchTestGraph();
    const symMap = symbolsIndex(graph);
    let ui = emptyGraphUiState();
    ui = setRailHidden(ui, 'lib', true);

    const res = searchGraph({ graph, uiState: ui, query: 'execute' });
    const promoted = promoteSearchReveal(ui, res.matches[0]!);
    expect(promoted.hiddenRails).toEqual([]);
    expect(promoted.nodeStates['lib/ops.py']).toBe('expanded');
    expect(promoted.symbolStates['sym:OpenOutputDir']).toBe('expanded');

    let foldedUi = setSectionFolded(emptyGraphUiState(), 'src', 'client/canvas', true);
    const pinPromoted = promotePinReveal(foldedUi, { railId: 'src', sectionId: 'client/canvas' });
    expect(pinPromoted.foldedSections['src']).toBeUndefined();

    const entry = symMap.get('sym:OpenOutputDir.execute')!;
    const symPromoted = promoteSymbolReveal(ui, entry.pin, entry.symbol, symMap);
    expect(symPromoted.hiddenRails).toEqual([]);
    expect(symPromoted.nodeStates['lib/ops.py']).toBe('expanded');
    expect(symPromoted.symbolStates['sym:OpenOutputDir']).toBe('expanded');
  });

  test('buildRailViews ensures a peeked symbol beyond MAX_VISIBLE_SYMBOLS is still rendered', () => {
    const manySymbols: BreadboardSymbol[] = Array.from({ length: MAX_VISIBLE_SYMBOLS + 15 }, (_, i) =>
      makeSymbol(`sym:fn_${i}`, { label: `fn_${i}` }),
    );
    const bigPin = makePin('src/big.ts', 'src', '(root)', manySymbols);
    const graph: ProjectedGraph = {
      directed: true,
      builtAt: '2026-12-09T00:00:00Z',
      builtAtCommit: null,
      rails: [
        {
          id: 'src',
          label: 'src',
          fileCount: 1,
          symbolCount: manySymbols.length,
          orphanCount: 0,
          sections: [{ id: '(root)', label: '(root)', pins: [bigPin] }],
        },
      ],
      edges: [],
      symbolEdges: [],
      communities: [],
      stats: {
        totalNodes: manySymbols.length + 1,
        fileCount: 1,
        symbolCount: manySymbols.length,
        edgeCount: 0,
        symbolEdgeCount: 0,
        orphanCount: 0,
        communityCount: 1,
        railCount: 1,
      },
    };

    const expanded = withNodeState(emptyGraphUiState(), 'src/big.ts', 'expanded');
    const deepId = `sym:fn_${MAX_VISIBLE_SYMBOLS + 10}`;

    const withoutEnsure = buildRailViews(graph, expanded);
    expect(renderedSymbolIds(withoutEnsure).has(deepId)).toBe(false);

    const withEnsure = buildRailViews(graph, expanded, { ensureSymbolId: deepId });
    expect(renderedSymbolIds(withEnsure).has(deepId)).toBe(true);
    expect(withEnsure[0]!.sections[0]!.pins[0]!.hiddenSymbolCount).toBe(14);
  });
});

describe('buildCanvasSearchHighlights & stepping', () => {
  test('aggregates hidden matches onto nearest visible rail, section, pin, or owner symbol', () => {
    const graph = buildSearchTestGraph();
    let ui = emptyGraphUiState();
    ui = setRailHidden(ui, 'lib', true);
    ui = setSectionFolded(ui, 'src', 'client/canvas', true);
    // src/client/BreadboardTab.tsx is visible & collapsed.

    const res = searchGraph({ graph, uiState: ui, query: 'e' });
    const views = buildRailViews(graph, ui);
    const visibleSyms = renderedSymbolIds(views);
    const highlights = buildCanvasSearchHighlights(res.matches, res.matches[0]!, res.needle, ui, visibleSyms);

    // Matches inside hidden rail `lib` aggregate onto hiddenRailMatchCounts
    expect((highlights.hiddenRailMatchCounts.get('lib') ?? 0)).toBeGreaterThan(0);
    // Matches inside folded section `client/canvas` aggregate onto foldedSectionMatchCounts
    expect(
      (highlights.foldedSectionMatchCounts.get(searchSectionKey('src', 'client/canvas')) ?? 0),
    ).toBeGreaterThan(0);
    // Visible pin BreadboardTab.tsx directly matches AND has collapsed symbol BreadboardTab inside
    expect(highlights.matchedPinIds.has('src/client/BreadboardTab.tsx')).toBe(true);
    expect(highlights.collapsedPinMatchCounts.get('src/client/BreadboardTab.tsx')).toBe(1);

    // Expand lib/ops.py without expanding OpenOutputDir: execute & poll land on collapsedOwnerMatchCounts!
    let uiOpsExpanded = withNodeState(emptyGraphUiState(), 'lib/ops.py', 'expanded');
    const execRes = searchGraph({ graph, uiState: uiOpsExpanded, query: 'execute' });
    const opsViews = buildRailViews(graph, uiOpsExpanded);
    const opsHighlights = buildCanvasSearchHighlights(
      execRes.matches,
      null,
      execRes.needle,
      uiOpsExpanded,
      renderedSymbolIds(opsViews),
    );
    expect(opsHighlights.collapsedOwnerMatchCounts.get('sym:OpenOutputDir')).toBe(1);
    expect(opsHighlights.pinsWithNestedMatches.has('lib/ops.py')).toBe(true);
  });

  test('stepSearchIndex wraps cleanly in both directions', () => {
    expect(stepSearchIndex(0, 3, 1)).toBe(1);
    expect(stepSearchIndex(2, 3, 1)).toBe(0);
    expect(stepSearchIndex(0, 3, -1)).toBe(2);
    expect(stepSearchIndex(2, 3, -1)).toBe(1);
    expect(stepSearchIndex(-1, 3, 1)).toBe(0);
    expect(stepSearchIndex(-1, 3, -1)).toBe(2);
    expect(stepSearchIndex(0, 0, 1)).toBe(-1);
  });

  test('symbolKindBadge maps common CBM kinds to compact tags', () => {
    expect(symbolKindBadge('Function')).toBe('fn');
    expect(symbolKindBadge('Method')).toBe('mtd');
    expect(symbolKindBadge('Class')).toBe('cls');
    expect(symbolKindBadge('Interface')).toBe('ifc');
    expect(symbolKindBadge('Type')).toBe('typ');
    expect(symbolKindBadge('Enum')).toBe('enm');
  });

  test('match id helpers produce distinct prefixed keys', () => {
    expect(railMatchId('src')).toBe('rail:src');
    expect(sectionMatchId('src', 'client')).toContain('section:');
    expect(fileMatchId('src/a.ts')).toBe('file:src/a.ts');
    expect(symbolMatchId('sym:1')).toBe('symbol:sym:1');
  });

  test('isProgrammaticEscapeBlur detects extension Escape blur while ignoring clicks, Tab, and window blur', () => {
    // Vimium Escape inside an input: blurs to body with no pointerdown while window stays focused
    expect(
      isProgrammaticEscapeBlur({
        hasRelatedTarget: false,
        windowFocused: true,
        activeIsBodyOrNull: true,
        msSincePointerDown: 500,
        intentionalHandoff: false,
      }),
    ).toBe(true);

    // Mouse click on non-focusable background
    expect(
      isProgrammaticEscapeBlur({
        hasRelatedTarget: false,
        windowFocused: true,
        activeIsBodyOrNull: true,
        msSincePointerDown: 20,
        intentionalHandoff: false,
      }),
    ).toBe(false);

    // Tabbing or clicking another focusable control
    expect(
      isProgrammaticEscapeBlur({
        hasRelatedTarget: true,
        windowFocused: true,
        activeIsBodyOrNull: false,
        msSincePointerDown: 500,
        intentionalHandoff: false,
      }),
    ).toBe(false);

    // Switching browser tab / window / address bar
    expect(
      isProgrammaticEscapeBlur({
        hasRelatedTarget: false,
        windowFocused: false,
        activeIsBodyOrNull: true,
        msSincePointerDown: 500,
        intentionalHandoff: false,
      }),
    ).toBe(false);

    // Intentional Stage 1 <-> Stage 2 focus handoff
    expect(
      isProgrammaticEscapeBlur({
        hasRelatedTarget: false,
        windowFocused: true,
        activeIsBodyOrNull: true,
        msSincePointerDown: 500,
        intentionalHandoff: true,
      }),
    ).toBe(false);
  });
});
