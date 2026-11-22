import { describe, expect, test } from 'bun:test';
import {
  hiddenRailAnchorId,
  symbolAnchorId,
} from '../src/client/canvas/layout.js';
import {
  buildFileConnections,
  buildSymbolConnections,
  buildSymbolWireSelection,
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

  test('groups symbol connections by remote file with relations and directions', () => {
    const connections = buildSymbolConnections(
      [edge('a1', 'b1'), edge('a1', 'b2', 'INFERRED', 'uses'), edge('c1', 'a1')],
      'a1',
      pins,
    );
    expect(connections).toHaveLength(2);
    expect(connections[0]).toMatchObject({
      fileId: 'src/b.ts',
      count: 2,
      outCount: 2,
      inCount: 0,
      relations: { calls: 1, uses: 1 },
    });
    expect(connections[1]).toMatchObject({ fileId: 'lib/c.ts', count: 1, inCount: 1 });
  });

  test('groups file connections by remote file', () => {
    const connections = buildFileConnections(
      [
        { id: 'a->b', source: 'src/a.ts', target: 'src/b.ts', weight: 2, relations: { imports: 2 } },
        { id: 'c->a', source: 'lib/c.ts', target: 'src/a.ts', weight: 1, relations: { calls: 1 } },
      ],
      'src/a.ts',
      pins,
    );
    expect(connections).toHaveLength(2);
    expect(connections[0]).toMatchObject({ fileId: 'src/b.ts', count: 1, relations: { imports: 2 } });
  });
});
