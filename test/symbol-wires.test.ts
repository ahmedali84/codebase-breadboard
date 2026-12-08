import { describe, expect, test } from 'bun:test';
import {
  hiddenRailAnchorId,
  symbolAnchorId,
} from '../src/client/canvas/layout.js';
import {
  applyConnectedSymbolsAction,
  buildSymbolWireSelection,
  connectedPinSummary,
  connectedSymbolsSummary,
  directOwnerChildSymbolIds,
  directPinChildSymbolIds,
  toggleSymbolSelection,
} from '../src/client/canvas/symbol-wires.js';
import type {
  BreadboardEdge,
  BreadboardGraphUiState,
  BreadboardPin,
  BreadboardSymbol,
  BreadboardSymbolEdge,
} from '../src/shared/types.js';
import { emptyGraphUiState } from '../src/shared/types.js';

function symbol(id: string): BreadboardSymbol {
  return {
    id,
    label: id,
    kind: 'function',
    sourceLocation: 'L1',
    community: 0,
    inDegree: 0,
    outDegree: 0,
    normalizedSize: 0.5,
  };
}

function pin(filePath: string, symbolIds: readonly string[], railId = 'src'): BreadboardPin {
  return {
    id: filePath,
    filePath,
    fileName: filePath.slice(filePath.lastIndexOf('/') + 1),
    railId,
    sectionId: '(root)',
    community: 0,
    communityColor: '#000000',
    symbolCount: symbolIds.length,
    symbols: symbolIds.map(symbol),
    inDegree: 1,
    outDegree: 1,
    totalDegree: 2,
    normalizedSize: 0.5,
    isOrphan: false,
  };
}

function edge(
  source: string,
  target: string,
  confidence: 'EXTRACTED' | 'INFERRED' = 'EXTRACTED',
  relation = 'calls',
): BreadboardSymbolEdge {
  return { id: `${source}->${target}:${relation}`, source, target, relation, confidence, weight: 1 };
}

const pins = new Map<string, BreadboardPin>([
  ['src/a.ts', pin('src/a.ts', ['a1', 'a2'])],
  ['src/b.ts', pin('src/b.ts', ['b1', 'b2'])],
  ['lib/c.ts', pin('lib/c.ts', ['c1'], 'lib')],
]);

function selection(
  edges: readonly BreadboardSymbolEdge[],
  state: BreadboardGraphUiState = emptyGraphUiState(),
  visible = new Set(['a1', 'a2', 'b1', 'b2', 'c1']),
) {
  return buildSymbolWireSelection(edges, ['a1'], 'a1', pins, visible, state);
}

describe('symbol wire selection', () => {
  test('draws symbol-to-symbol when the remote row is visible', () => {
    const result = selection([edge('a1', 'b1')]);
    expect(result.wires).toHaveLength(1);
    expect(result.wires[0]).toMatchObject({
      from: symbolAnchorId('a1'),
      to: symbolAnchorId('b1'),
      direction: 'out',
      count: 1,
      inferred: false,
    });
    expect(result.connectedPinIds).toEqual(new Set(['src/a.ts', 'src/b.ts']));
  });

  test('aggregates a hidden remote symbol to its file pin', () => {
    const result = selection([edge('a1', 'b1'), edge('a1', 'b2')], emptyGraphUiState(), new Set(['a1']));
    expect(result.wires).toHaveLength(1);
    expect(result.wires[0]).toMatchObject({
      from: symbolAnchorId('a1'),
      to: 'src/b.ts',
      count: 2,
    });
  });

  test('aggregates into a hidden rail anchor and keeps inferred distinct', () => {
    const state = { ...emptyGraphUiState(), hiddenRails: ['lib'] };
    const result = selection([edge('a1', 'c1', 'INFERRED')], state);
    expect(result.wires).toHaveLength(1);
    expect(result.wires[0]).toMatchObject({
      to: hiddenRailAnchorId('lib'),
      inferred: true,
    });
  });

  test('keeps the selected symbol and its parent pin focused without edges', () => {
    const result = selection([], emptyGraphUiState(), new Set(['a1']));
    expect(result.wires).toEqual([]);
    expect(result.connectedPinIds).toEqual(new Set(['src/a.ts']));
    expect(result.connectedSymbolIds).toEqual(new Set(['a1']));
  });

  test('caps distinct wires and reports the remainder', () => {
    const result = buildSymbolWireSelection(
      [edge('a1', 'b1'), edge('a1', 'b2'), edge('a1', 'c1')],
      ['a1'],
      'a1',
      pins,
      new Set(['a1', 'b1', 'b2', 'c1']),
      emptyGraphUiState(),
      1,
    );
    expect(result.wires).toHaveLength(1);
    expect(result.hiddenCount).toBe(2);
  });

  test('aggregates owner symbol wires across members, drops intra-owner calls, and lands remote wires on collapsed owners', () => {
    const classPin: BreadboardPin = {
      ...pin('ops.py', [], '(root)'),
      symbolCount: 5,
      symbols: [
        { ...symbol('ops.OpA'), label: 'OpA', kind: 'class', memberCount: 2 },
        { ...symbol('ops.OpA.exec'), label: 'exec', kind: 'method', parentId: 'ops.OpA', parentLabel: 'OpA' },
        { ...symbol('ops.OpA.helper'), label: 'helper', kind: 'method', parentId: 'ops.OpA', parentLabel: 'OpA' },
        { ...symbol('ops.OpB'), label: 'OpB', kind: 'class', memberCount: 1 },
        { ...symbol('ops.OpB.run'), label: 'run', kind: 'method', parentId: 'ops.OpB', parentLabel: 'OpB' },
      ],
    };
    const funcPin: BreadboardPin = {
      ...pin('func.py', ['func.get_props'], '(root)'),
    };
    const hierarchyPins = new Map<string, BreadboardPin>([
      ['ops.py', classPin],
      ['func.py', funcPin],
    ]);
    const hierarchyEdges: readonly BreadboardSymbolEdge[] = [
      edge('ops.OpA.exec', 'func.get_props'),
      edge('ops.OpA.helper', 'func.get_props'),
      // Intra-class call inside OpA
      edge('ops.OpA.exec', 'ops.OpA.helper'),
      // Cross-class call from OpA.exec -> OpB.run
      edge('ops.OpA.exec', 'ops.OpB.run'),
    ];

    // Selecting OpA (collapsed) aggregates its members' external calls, drops intra-class calls,
    // and lands the call to OpB.run on the visible collapsed OpB row.
    const collapsedVisible = new Set(['ops.OpA', 'ops.OpB', 'func.get_props']);
    const collapsedResult = buildSymbolWireSelection(
      hierarchyEdges,
      ['ops.OpA'],
      'ops.OpA',
      hierarchyPins,
      collapsedVisible,
      emptyGraphUiState(),
    );
    expect(collapsedResult.wires).toEqual([
      expect.objectContaining({
        from: symbolAnchorId('ops.OpA'),
        to: symbolAnchorId('func.get_props'),
        direction: 'out',
        count: 2,
      }),
      expect.objectContaining({
        from: symbolAnchorId('ops.OpA'),
        to: symbolAnchorId('ops.OpB'),
        direction: 'out',
        count: 1,
      }),
    ]);
    expect(collapsedResult.connectedSymbolIds).toEqual(
      new Set(['ops.OpA', 'ops.OpB', 'func.get_props']),
    );

    // Expanding OpA does not move OpA's own wires onto its children when OpA itself is selected.
    const expandedOpAVisible = new Set([
      'ops.OpA',
      'ops.OpA.exec',
      'ops.OpA.helper',
      'ops.OpB',
      'func.get_props',
    ]);
    const expandedOwnerResult = buildSymbolWireSelection(
      hierarchyEdges,
      ['ops.OpA'],
      'ops.OpA',
      hierarchyPins,
      expandedOpAVisible,
      emptyGraphUiState(),
    );
    expect(expandedOwnerResult.wires).toEqual(collapsedResult.wires);
    expect(expandedOwnerResult.connectedSymbolIds).toEqual(
      new Set(['ops.OpA', 'ops.OpB', 'func.get_props']),
    );

    // Drilling down into OpA.exec reveals the intra-class wire to OpA.helper while still landing on collapsed OpB.
    const memberResult = buildSymbolWireSelection(
      hierarchyEdges,
      ['ops.OpA.exec'],
      'ops.OpA.exec',
      hierarchyPins,
      expandedOpAVisible,
      emptyGraphUiState(),
    );
    expect(memberResult.wires).toEqual([
      expect.objectContaining({
        from: symbolAnchorId('ops.OpA.exec'),
        to: symbolAnchorId('func.get_props'),
        count: 1,
      }),
      expect.objectContaining({
        from: symbolAnchorId('ops.OpA.exec'),
        to: symbolAnchorId('ops.OpA.helper'),
        count: 1,
      }),
      expect.objectContaining({
        from: symbolAnchorId('ops.OpA.exec'),
        to: symbolAnchorId('ops.OpB'),
        count: 1,
      }),
    ]);
    expect(memberResult.connectedSymbolIds).toEqual(
      new Set(['ops.OpA', 'ops.OpA.exec', 'ops.OpA.helper', 'ops.OpB', 'func.get_props']),
    );
  });

  test('keeps visible parent symbols unmuted for connected, selected, and deeply nested members', () => {
    const opsPin: BreadboardPin = {
      ...pin('ops.py', [], '(root)'),
      symbolCount: 7,
      symbols: [
        { ...symbol('ops.OpenOutputDir'), label: 'OpenOutputDir', kind: 'class', memberCount: 2 },
        {
          ...symbol('ops.OpenOutputDir.execute'),
          label: 'execute',
          kind: 'method',
          parentId: 'ops.OpenOutputDir',
          parentLabel: 'OpenOutputDir',
        },
        {
          ...symbol('ops.OpenOutputDir.poll'),
          label: 'poll',
          kind: 'method',
          parentId: 'ops.OpenOutputDir',
          parentLabel: 'OpenOutputDir',
        },
        { ...symbol('ops.Outer'), label: 'Outer', kind: 'class', memberCount: 1 },
        {
          ...symbol('ops.Outer.Inner'),
          label: 'Inner',
          kind: 'class',
          memberCount: 1,
          parentId: 'ops.Outer',
          parentLabel: 'Outer',
        },
        {
          ...symbol('ops.Outer.Inner.run'),
          label: 'run',
          kind: 'method',
          parentId: 'ops.Outer.Inner',
          parentLabel: 'Outer.Inner',
        },
        { ...symbol('ops.Unrelated'), label: 'Unrelated', kind: 'class' },
      ],
    };
    const funcPin: BreadboardPin = {
      ...pin('functions.py', ['fn.get_props'], '(root)'),
    };
    const testPins = new Map<string, BreadboardPin>([
      ['ops.py', opsPin],
      ['functions.py', funcPin],
    ]);
    const visible = new Set([
      'fn.get_props',
      'ops.OpenOutputDir',
      'ops.OpenOutputDir.execute',
      'ops.OpenOutputDir.poll',
      'ops.Outer',
      'ops.Outer.Inner',
      'ops.Outer.Inner.run',
      'ops.Unrelated',
    ]);

    // Connected member: selecting get_props unmutes OpenOutputDir alongside execute, leaving poll muted.
    const connectedResult = buildSymbolWireSelection(
      [edge('ops.OpenOutputDir.execute', 'fn.get_props')],
      ['fn.get_props'],
      'fn.get_props',
      testPins,
      visible,
      emptyGraphUiState(),
    );
    expect(connectedResult.connectedPinIds).toEqual(new Set(['functions.py', 'ops.py']));
    expect(connectedResult.connectedSymbolIds).toEqual(
      new Set(['fn.get_props', 'ops.OpenOutputDir', 'ops.OpenOutputDir.execute']),
    );

    // Selected member with no edges: parent owner still stays unmuted, sibling stays muted.
    const selectedMemberResult = buildSymbolWireSelection(
      [],
      ['ops.OpenOutputDir.execute'],
      'ops.OpenOutputDir.execute',
      testPins,
      visible,
      emptyGraphUiState(),
    );
    expect(selectedMemberResult.connectedPinIds).toEqual(new Set(['ops.py']));
    expect(selectedMemberResult.connectedSymbolIds).toEqual(
      new Set(['ops.OpenOutputDir', 'ops.OpenOutputDir.execute']),
    );

    // Deeper ancestor chain: all visible ancestors of a connected nested member stay unmuted.
    const nestedResult = buildSymbolWireSelection(
      [edge('ops.Outer.Inner.run', 'fn.get_props')],
      ['fn.get_props'],
      'fn.get_props',
      testPins,
      visible,
      emptyGraphUiState(),
    );
    expect(nestedResult.connectedSymbolIds).toEqual(
      new Set(['fn.get_props', 'ops.Outer', 'ops.Outer.Inner', 'ops.Outer.Inner.run']),
    );
  });
});

describe('toggleSymbolSelection', () => {
  const parents: Readonly<Record<string, string>> = {
    'ops.OpA.exec': 'ops.OpA',
    'ops.OpA.poll': 'ops.OpA',
    'ops.OpB.exec': 'ops.OpB',
  };
  const parentOf = (id: string) => parents[id];

  test('forbids selecting an owner and its own member simultaneously while allowing disjoint multi-selection', () => {
    expect(toggleSymbolSelection(['ops.OpA'], 'ops.OpA.exec', true, parentOf)).toEqual([
      'ops.OpA.exec',
    ]);
    expect(
      toggleSymbolSelection(['ops.OpA.exec', 'ops.OpA.poll'], 'ops.OpA', true, parentOf),
    ).toEqual(['ops.OpA']);
    expect(
      toggleSymbolSelection(['ops.OpA.exec', 'func.get_props'], 'ops.OpA', true, parentOf),
    ).toEqual(['func.get_props', 'ops.OpA']);
    expect(toggleSymbolSelection(['ops.OpA.exec'], 'func.get_props', true, parentOf)).toEqual([
      'ops.OpA.exec',
      'func.get_props',
    ]);
    expect(toggleSymbolSelection(['ops.OpB'], 'ops.OpA.exec', true, parentOf)).toEqual([
      'ops.OpB',
      'ops.OpA.exec',
    ]);
    expect(toggleSymbolSelection(['ops.OpA'], 'ops.OpA', true, parentOf)).toEqual([]);
    expect(toggleSymbolSelection(['ops.OpA', 'ops.OpB'], 'ops.OpA.exec', false, parentOf)).toEqual([
      'ops.OpA.exec',
    ]);
  });
});

describe('direct child selection', () => {
  const mixedPin: BreadboardPin = {
    ...pin('src/ops.ts', []),
    symbolCount: 5,
    symbols: [
      { ...symbol('ops.OpA'), kind: 'class', memberCount: 2 },
      { ...symbol('ops.OpA.exec'), kind: 'method', parentId: 'ops.OpA', parentLabel: 'OpA' },
      { ...symbol('ops.OpA.poll'), kind: 'method', parentId: 'ops.OpA', parentLabel: 'OpA' },
      { ...symbol('ops.OpB'), kind: 'class', memberCount: 1 },
      { ...symbol('ops.OpB.run'), kind: 'method', parentId: 'ops.OpB', parentLabel: 'OpB' },
      symbol('ops.helper'),
    ],
  };

  test('directPinChildSymbolIds selects only top-level symbols in order', () => {
    expect(directPinChildSymbolIds(mixedPin)).toEqual(['ops.OpA', 'ops.OpB', 'ops.helper']);
    expect(directPinChildSymbolIds(pin('src/empty.ts', []))).toEqual([]);
  });

  test('directOwnerChildSymbolIds selects only direct members of the requested owner', () => {
    expect(directOwnerChildSymbolIds(mixedPin, 'ops.OpA')).toEqual([
      'ops.OpA.exec',
      'ops.OpA.poll',
    ]);
    expect(directOwnerChildSymbolIds(mixedPin, 'ops.OpB')).toEqual(['ops.OpB.run']);
    expect(directOwnerChildSymbolIds(mixedPin, 'ops.helper')).toEqual([]);
  });
});

describe('connected symbol expand/collapse toggle', () => {
  const uiPin: BreadboardPin = {
    ...pin('src/ui.py', [], 'src'),
    symbolCount: 6,
    symbols: [
      { ...symbol('ui.TokenPanel'), label: 'TokenPanel', kind: 'class', memberCount: 2 },
      { ...symbol('ui.TokenPanel.draw'), label: 'draw', kind: 'method', parentId: 'ui.TokenPanel', parentLabel: 'TokenPanel' },
      { ...symbol('ui.TokenPanel.helper'), label: 'helper', kind: 'method', parentId: 'ui.TokenPanel', parentLabel: 'TokenPanel' },
      { ...symbol('ui.OtherPanel'), label: 'OtherPanel', kind: 'class', memberCount: 1 },
      { ...symbol('ui.OtherPanel.render'), label: 'render', kind: 'method', parentId: 'ui.OtherPanel', parentLabel: 'OtherPanel' },
      { ...symbol('ui.top_fn'), label: 'top_fn', kind: 'function' },
    ],
  };

  const functionsPin: BreadboardPin = {
    ...pin('src/utils/functions.py', [], 'src'),
    sectionId: 'utils',
    symbolCount: 5,
    symbols: [
      { ...symbol('fn.format'), label: 'format', kind: 'function' },
      { ...symbol('fn.Helper'), label: 'Helper', kind: 'class', memberCount: 1 },
      { ...symbol('fn.Helper.compute'), label: 'compute', kind: 'method', parentId: 'fn.Helper', parentLabel: 'Helper' },
      { ...symbol('fn.Unused'), label: 'Unused', kind: 'class', memberCount: 1 },
      { ...symbol('fn.Unused.noop'), label: 'noop', kind: 'method', parentId: 'fn.Unused', parentLabel: 'Unused' },
    ],
  };

  const remotePin: BreadboardPin = {
    ...pin('lib/remote.py', [], 'lib'),
    symbolCount: 2,
    symbols: [
      { ...symbol('rem.Base'), label: 'Base', kind: 'class', memberCount: 1 },
      { ...symbol('rem.Base.init'), label: 'init', kind: 'method', parentId: 'rem.Base', parentLabel: 'Base' },
    ],
  };

  const unrelatedPin: BreadboardPin = {
    ...pin('src/unrelated.py', ['unrel.fn'], 'src'),
  };

  const graphPins = new Map<string, BreadboardPin>([
    ['src/ui.py', uiPin],
    ['src/utils/functions.py', functionsPin],
    ['lib/remote.py', remotePin],
    ['src/unrelated.py', unrelatedPin],
  ]);

  const graphEdges: readonly BreadboardSymbolEdge[] = [
    // Outgoing from member of TokenPanel to top-level function and nested method in folded section
    edge('ui.TokenPanel.draw', 'fn.format'),
    edge('ui.TokenPanel.draw', 'fn.Helper.compute'),
    // Incoming from remote class itself (not its member) in a hidden rail
    edge('rem.Base', 'ui.TokenPanel'),
    // Intra-class call inside TokenPanel (ignored when TokenPanel is active)
    edge('ui.TokenPanel.draw', 'ui.TokenPanel.helper'),
    // Same-file top-level call
    edge('ui.TokenPanel.draw', 'ui.top_fn'),
  ];

  test('expands hidden rails, folded sections, remote files, and connected owner classes only, then flips to collapse', () => {
    const initial: BreadboardGraphUiState = {
      ...emptyGraphUiState(),
      nodeStates: {
        'src/ui.py': 'expanded',
        'src/unrelated.py': 'expanded',
      },
      symbolStates: {
        'fn.Unused': 'collapsed',
      },
      hiddenRails: ['lib'],
      foldedSections: { src: ['utils'] },
    };

    const before = connectedSymbolsSummary(graphEdges, 'ui.TokenPanel', graphPins, initial);
    expect(before.action).toBe('expand');
    expect(before.pins.map((p) => p.id).sort()).toEqual(['lib/remote.py', 'src/utils/functions.py']);
    // Only fn.Helper is connected via a member; rem.Base is targeted directly, fn.Unused is unconnected.
    expect(before.ownerSymbolIds).toEqual(['fn.Helper']);

    const expanded = applyConnectedSymbolsAction(initial, before);
    expect(expanded.hiddenRails).toEqual([]);
    expect(expanded.foldedSections).toEqual({});
    expect(expanded.nodeStates).toEqual({
      'src/ui.py': 'expanded',
      'src/unrelated.py': 'expanded',
      'src/utils/functions.py': 'expanded',
      'lib/remote.py': 'expanded',
    });
    expect(expanded.symbolStates['fn.Helper']).toBe('expanded');
    expect(expanded.symbolStates['fn.Unused']).toBe('collapsed');
    expect(expanded.symbolStates['rem.Base']).toBeUndefined();

    // Once all connected targets are revealed and expanded, the toggle flips to collapse.
    const afterExpand = connectedSymbolsSummary(graphEdges, 'ui.TokenPanel', graphPins, expanded);
    expect(afterExpand.action).toBe('collapse');

    // Collapsing closes only connected remote files and connected owner classes,
    // leaving active pin, unrelated expanded files, rails, and sections untouched.
    const collapsed = applyConnectedSymbolsAction(expanded, afterExpand);
    expect(collapsed.hiddenRails).toEqual([]);
    expect(collapsed.foldedSections).toEqual({});
    expect(collapsed.nodeStates).toEqual({
      'src/ui.py': 'expanded',
      'src/unrelated.py': 'expanded',
    });
    expect(collapsed.symbolStates['fn.Helper']).toBeUndefined();

    // Flips cleanly back to expand.
    const afterCollapse = connectedSymbolsSummary(graphEdges, 'ui.TokenPanel', graphPins, collapsed);
    expect(afterCollapse.action).toBe('expand');
  });

  test('stays on expand in every mixed state (partial files, collapsed owner, hidden rail, folded section)', () => {
    // One remote file expanded, one collapsed
    const partialFiles: BreadboardGraphUiState = {
      ...emptyGraphUiState(),
      nodeStates: { 'src/ui.py': 'expanded', 'src/utils/functions.py': 'expanded' },
      symbolStates: { 'fn.Helper': 'expanded' },
    };
    expect(connectedSymbolsSummary(graphEdges, 'ui.TokenPanel', graphPins, partialFiles).action).toBe(
      'expand',
    );

    // Both remote files expanded, but connected owner class still collapsed
    const collapsedOwner: BreadboardGraphUiState = {
      ...emptyGraphUiState(),
      nodeStates: {
        'src/ui.py': 'expanded',
        'src/utils/functions.py': 'expanded',
        'lib/remote.py': 'expanded',
      },
    };
    expect(
      connectedSymbolsSummary(graphEdges, 'ui.TokenPanel', graphPins, collapsedOwner).action,
    ).toBe('expand');

    // Remote files & owner expanded, but one remote file sits in a hidden rail
    const hiddenRailState: BreadboardGraphUiState = {
      ...emptyGraphUiState(),
      nodeStates: {
        'src/ui.py': 'expanded',
        'src/utils/functions.py': 'expanded',
        'lib/remote.py': 'expanded',
      },
      symbolStates: { 'fn.Helper': 'expanded' },
      hiddenRails: ['lib'],
    };
    expect(
      connectedSymbolsSummary(graphEdges, 'ui.TokenPanel', graphPins, hiddenRailState).action,
    ).toBe('expand');

    // Remote files & owner expanded, but one remote file sits in a folded section
    const foldedSectionState: BreadboardGraphUiState = {
      ...emptyGraphUiState(),
      nodeStates: {
        'src/ui.py': 'expanded',
        'src/utils/functions.py': 'expanded',
        'lib/remote.py': 'expanded',
      },
      symbolStates: { 'fn.Helper': 'expanded' },
      foldedSections: { src: ['utils'] },
    };
    expect(
      connectedSymbolsSummary(graphEdges, 'ui.TokenPanel', graphPins, foldedSectionState).action,
    ).toBe('expand');
  });

  test('handles same-file sibling class members without collapsing the active file or active parent class', () => {
    const sameFileEdges: readonly BreadboardSymbolEdge[] = [
      edge('ui.TokenPanel.draw', 'ui.TokenPanel.helper'),
      edge('ui.TokenPanel.draw', 'ui.OtherPanel.render'),
    ];
    const base: BreadboardGraphUiState = {
      ...emptyGraphUiState(),
      nodeStates: { 'src/ui.py': 'expanded' },
      symbolStates: { 'ui.TokenPanel': 'expanded' },
    };

    const summary = connectedSymbolsSummary(sameFileEdges, 'ui.TokenPanel.draw', graphPins, base);
    expect(summary.pins).toEqual([]);
    expect(summary.ownerSymbolIds).toEqual(['ui.OtherPanel']);
    expect(summary.action).toBe('expand');

    const expanded = applyConnectedSymbolsAction(base, summary);
    expect(expanded.symbolStates).toEqual({
      'ui.TokenPanel': 'expanded',
      'ui.OtherPanel': 'expanded',
    });

    const afterExpand = connectedSymbolsSummary(sameFileEdges, 'ui.TokenPanel.draw', graphPins, expanded);
    expect(afterExpand.action).toBe('collapse');

    const collapsed = applyConnectedSymbolsAction(expanded, afterExpand);
    expect(collapsed.nodeStates).toEqual({ 'src/ui.py': 'expanded' });
    expect(collapsed.symbolStates).toEqual({ 'ui.TokenPanel': 'expanded' });
  });

  test('returns null action and no-ops for orphans, same-file-only top-level calls, or null active symbol', () => {
    const state: BreadboardGraphUiState = {
      ...emptyGraphUiState(),
      nodeStates: { 'src/ui.py': 'expanded' },
      symbolStates: { 'ui.TokenPanel': 'expanded' },
    };

    // Orphan symbol
    const orphan = connectedSymbolsSummary(graphEdges, 'unrel.fn', graphPins, state);
    expect(orphan.action).toBeNull();
    expect(applyConnectedSymbolsAction(state, orphan)).toBe(state);

    // Same-file top-level only + intra-class only
    const sameFileOnly = connectedSymbolsSummary(
      [edge('ui.TokenPanel.draw', 'ui.top_fn'), edge('ui.TokenPanel.draw', 'ui.TokenPanel.helper')],
      'ui.TokenPanel.draw',
      graphPins,
      state,
    );
    expect(sameFileOnly.action).toBeNull();
    expect(applyConnectedSymbolsAction(state, sameFileOnly)).toBe(state);

    // Null / unknown active symbol
    expect(connectedSymbolsSummary(graphEdges, null, graphPins, state).action).toBeNull();
    expect(connectedSymbolsSummary(graphEdges, 'does.not.exist', graphPins, state).action).toBeNull();
  });
});

describe('connected file pin expand/collapse toggle', () => {
  function fileEdge(source: string, target: string): BreadboardEdge {
    return {
      id: `${source}->${target}`,
      source,
      target,
      weight: 1,
      relations: ['imports'],
    };
  }

  const mainPin: BreadboardPin = {
    ...pin('src/ui.py', ['ui.main'], 'src'),
  };
  const utilsPin: BreadboardPin = {
    ...pin('src/utils/functions.py', [], 'src'),
    sectionId: 'utils',
    symbolCount: 2,
    symbols: [
      { ...symbol('fn.Helper'), label: 'Helper', kind: 'class', memberCount: 1 },
      { ...symbol('fn.Helper.run'), label: 'run', kind: 'method', parentId: 'fn.Helper', parentLabel: 'Helper' },
    ],
  };
  const remotePin: BreadboardPin = {
    ...pin('lib/remote.py', ['rem.call'], 'lib'),
  };
  const emptyPin: BreadboardPin = {
    ...pin('docs/empty.py', [], 'docs'),
  };
  const unrelatedPin: BreadboardPin = {
    ...pin('src/unrelated.py', ['unrel.fn'], 'src'),
  };

  const filePins = new Map<string, BreadboardPin>([
    ['src/ui.py', mainPin],
    ['src/utils/functions.py', utilsPin],
    ['lib/remote.py', remotePin],
    ['docs/empty.py', emptyPin],
    ['src/unrelated.py', unrelatedPin],
  ]);

  const fileEdges: readonly BreadboardEdge[] = [
    fileEdge('src/ui.py', 'src/utils/functions.py'),
    fileEdge('lib/remote.py', 'src/ui.py'),
    fileEdge('src/ui.py', 'src/ui.py'),
  ];

  test('reveals hidden rails and folded sections, expands connected files one level, then flips to collapse', () => {
    const initial: BreadboardGraphUiState = {
      ...emptyGraphUiState(),
      nodeStates: { 'src/unrelated.py': 'expanded' },
      hiddenRails: ['lib'],
      foldedSections: { src: ['utils'] },
    };

    const before = connectedPinSummary(fileEdges, 'src/ui.py', filePins, initial);
    expect(before.action).toBe('expand');
    expect(before.ownerSymbolIds).toEqual([]);
    expect(before.pins.map((p) => p.id).sort()).toEqual(['lib/remote.py', 'src/utils/functions.py']);

    const expanded = applyConnectedSymbolsAction(initial, before);
    expect(expanded.hiddenRails).toEqual([]);
    expect(expanded.foldedSections).toEqual({});
    // Active pin stays collapsed; connected files expand one level; classes stay collapsed.
    expect(expanded.nodeStates).toEqual({
      'src/unrelated.py': 'expanded',
      'src/utils/functions.py': 'expanded',
      'lib/remote.py': 'expanded',
    });
    expect(expanded.symbolStates).toEqual({});

    const afterExpand = connectedPinSummary(fileEdges, 'src/ui.py', filePins, expanded);
    expect(afterExpand.action).toBe('collapse');

    const collapsed = applyConnectedSymbolsAction(expanded, afterExpand);
    expect(collapsed.hiddenRails).toEqual([]);
    expect(collapsed.foldedSections).toEqual({});
    expect(collapsed.nodeStates).toEqual({ 'src/unrelated.py': 'expanded' });

    const afterCollapse = connectedPinSummary(fileEdges, 'src/ui.py', filePins, collapsed);
    expect(afterCollapse.action).toBe('expand');
  });

  test('stays on expand for mixed file states (partial expanded, hidden rail, folded section)', () => {
    const partial: BreadboardGraphUiState = {
      ...emptyGraphUiState(),
      nodeStates: { 'src/utils/functions.py': 'expanded' },
    };
    expect(connectedPinSummary(fileEdges, 'src/ui.py', filePins, partial).action).toBe('expand');

    const hiddenRail: BreadboardGraphUiState = {
      ...emptyGraphUiState(),
      nodeStates: {
        'src/utils/functions.py': 'expanded',
        'lib/remote.py': 'expanded',
      },
      hiddenRails: ['lib'],
    };
    expect(connectedPinSummary(fileEdges, 'src/ui.py', filePins, hiddenRail).action).toBe('expand');

    const foldedSection: BreadboardGraphUiState = {
      ...emptyGraphUiState(),
      nodeStates: {
        'src/utils/functions.py': 'expanded',
        'lib/remote.py': 'expanded',
      },
      foldedSections: { src: ['utils'] },
    };
    expect(connectedPinSummary(fileEdges, 'src/ui.py', filePins, foldedSection).action).toBe(
      'expand',
    );
  });

  test('handles symbol-less connected files cleanly without storing expanded state on them', () => {
    const mixedEdges: readonly BreadboardEdge[] = [
      fileEdge('src/ui.py', 'docs/empty.py'),
      fileEdge('src/ui.py', 'lib/remote.py'),
    ];
    const hiddenEmpty: BreadboardGraphUiState = {
      ...emptyGraphUiState(),
      nodeStates: { 'lib/remote.py': 'expanded' },
      hiddenRails: ['docs'],
    };

    const reveal = connectedPinSummary(mixedEdges, 'src/ui.py', filePins, hiddenEmpty);
    expect(reveal.action).toBe('expand');
    const revealed = applyConnectedSymbolsAction(hiddenEmpty, reveal);
    expect(revealed.hiddenRails).toEqual([]);
    expect(revealed.nodeStates).toEqual({ 'lib/remote.py': 'expanded' });

    // Once visible, flips to collapse (collapsing only lib/remote.py).
    const readyToCollapse = connectedPinSummary(mixedEdges, 'src/ui.py', filePins, revealed);
    expect(readyToCollapse.action).toBe('collapse');

    // Connected ONLY to a symbol-less file in a hidden rail: reveals it, then disables.
    const onlyEmptyEdges: readonly BreadboardEdge[] = [fileEdge('src/ui.py', 'docs/empty.py')];
    const onlyEmptyInitial: BreadboardGraphUiState = {
      ...emptyGraphUiState(),
      hiddenRails: ['docs'],
    };
    const revealOnlyEmpty = connectedPinSummary(
      onlyEmptyEdges,
      'src/ui.py',
      filePins,
      onlyEmptyInitial,
    );
    expect(revealOnlyEmpty.action).toBe('expand');
    const afterRevealOnlyEmpty = applyConnectedSymbolsAction(onlyEmptyInitial, revealOnlyEmpty);
    expect(afterRevealOnlyEmpty.hiddenRails).toEqual([]);
    expect(afterRevealOnlyEmpty.nodeStates).toEqual({});
    expect(
      connectedPinSummary(onlyEmptyEdges, 'src/ui.py', filePins, afterRevealOnlyEmpty).action,
    ).toBeNull();
  });

  test('returns null action for orphans, self-loops only, or null/unknown pins', () => {
    const state = emptyGraphUiState();
    expect(connectedPinSummary(fileEdges, 'src/unrelated.py', filePins, state).action).toBeNull();
    expect(
      connectedPinSummary([fileEdge('src/ui.py', 'src/ui.py')], 'src/ui.py', filePins, state)
        .action,
    ).toBeNull();
    expect(connectedPinSummary(fileEdges, null, filePins, state).action).toBeNull();
    expect(connectedPinSummary(fileEdges, 'missing.py', filePins, state).action).toBeNull();
  });
});
