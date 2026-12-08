import { describe, expect, test } from 'bun:test';
import {
  hiddenRailAnchorId,
  symbolAnchorId,
} from '../src/client/canvas/layout.js';
import {
  buildSymbolWireSelection,
  directOwnerChildSymbolIds,
  directPinChildSymbolIds,
  toggleSymbolSelection,
} from '../src/client/canvas/symbol-wires.js';
import type {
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
