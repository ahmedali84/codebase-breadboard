import { describe, expect, test } from 'bun:test';
import {
  anchoredScroll,
  buildWirePath,
  clampZoom,
  fitZoom,
  MAX_ZOOM,
  MIN_ZOOM,
  markerSize,
  selectWireEdges,
  WIRE_IN_COLOR,
  WIRE_OUT_COLOR,
} from '../src/client/canvas/model.js';
import type { BreadboardEdge } from '../src/shared/types.js';

function edge(source: string, target: string): BreadboardEdge {
  return { id: `${source}->${target}`, source, target, weight: 1, relations: { imports: 1 } };
}

function pathNumbers(path: string): number[] {
  return (path.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
}

describe('markerSize', () => {
  test('clamps to the 10-20px range', () => {
    expect(markerSize(0)).toBe(10);
    expect(markerSize(0.25)).toBe(15);
    expect(markerSize(1)).toBe(20);
    expect(markerSize(-4)).toBe(10);
    expect(markerSize(9)).toBe(20);
    expect(markerSize(Number.NaN)).toBe(10);
  });
});

describe('zoom math', () => {
  test('clampZoom respects the configured limits', () => {
    expect(clampZoom(0)).toBe(MIN_ZOOM);
    expect(clampZoom(99)).toBe(MAX_ZOOM);
    expect(clampZoom(1.25)).toBe(1.25);
    expect(clampZoom(Number.NaN)).toBe(1);
  });

  test('fitZoom fits both axes and never upscales past the requested maximum', () => {
    expect(fitZoom(1000, 500, 500, 400)).toBeCloseTo(0.468, 5);
    expect(fitZoom(100, 100, 500, 400)).toBe(1);
    expect(fitZoom(0, 100, 500, 400)).toBe(1);
  });

  test('anchoredScroll keeps the content point under the pointer fixed', () => {
    const result = anchoredScroll({
      scrollLeft: 100,
      scrollTop: 50,
      pointerX: 30,
      pointerY: 20,
      oldZoom: 1,
      newZoom: 2,
    });
    expect(result).toEqual({ scrollLeft: 230, scrollTop: 120 });

    // contentX before = (100 + 30) / 1 = 130; after = (230 + 30) / 2 = 130.
    expect((result.scrollLeft + 30) / 2).toBe(130);
    expect((result.scrollTop + 20) / 2).toBe(70);
  });

  test('anchoredScroll never produces a negative scroll offset', () => {
    const result = anchoredScroll({
      scrollLeft: 0,
      scrollTop: 0,
      pointerX: 10,
      pointerY: 10,
      oldZoom: 2,
      newZoom: 1,
    });
    expect(result.scrollLeft).toBeGreaterThanOrEqual(0);
    expect(result.scrollTop).toBeGreaterThanOrEqual(0);
  });
});

describe('selectWireEdges', () => {
  const edges = [edge('a', 'b'), edge('c', 'a'), edge('b', 'c'), edge('d', 'a')];

  test('returns nothing without a selection', () => {
    expect(selectWireEdges(edges, [], null)).toEqual({ wires: [], hiddenCount: 0 });
  });

  test('colors edges relative to the single selected pin', () => {
    const { wires } = selectWireEdges(edges, ['a'], 'a');
    expect(wires.map((wire) => [wire.edge.id, wire.direction])).toEqual([
      ['a->b', 'out'],
      ['c->a', 'in'],
      ['d->a', 'in'],
    ]);
  });

  test('colors a multi-selection relative to the active pin', () => {
    const { wires } = selectWireEdges(edges, ['a', 'b'], 'b');
    // a->b is incoming to the active b; b->c is outgoing from b; edges without
    // the active endpoint follow whichever endpoint is selected.
    expect(wires.map((wire) => [wire.edge.id, wire.direction])).toEqual([
      ['a->b', 'in'],
      ['c->a', 'in'],
      ['b->c', 'out'],
      ['d->a', 'in'],
    ]);
  });

  test('caps rendered wires and reports the remainder', () => {
    const many = Array.from({ length: 5 }, (_, index) => edge(`n${index}`, 'hub'));
    const { wires, hiddenCount } = selectWireEdges(many, ['hub'], 'hub', 2);
    expect(wires).toHaveLength(2);
    expect(hiddenCount).toBe(3);
  });
});

describe('buildWirePath', () => {
  test('same-rail wires bow to the right of the marker column', () => {
    const path = buildWirePath({ x: 100, y: 100 }, { x: 100, y: 200 }, 'out');
    const values = pathNumbers(path);
    expect(values[0]).toBe(100);
    expect(values[2]!).toBeGreaterThan(values[0]!); // first control x
    expect(values[4]!).toBeGreaterThan(values[6]!); // second control x
    expect(path).toContain('C');
  });

  test('cross-rail wires use horizontal tangents with an in/out bow', () => {
    const outgoing = pathNumbers(buildWirePath({ x: 100, y: 100 }, { x: 400, y: 300 }, 'out'));
    const incoming = pathNumbers(buildWirePath({ x: 100, y: 100 }, { x: 400, y: 300 }, 'in'));
    expect(outgoing[3]!).toBeLessThan(outgoing[1]!);
    expect(incoming[3]!).toBeGreaterThan(incoming[1]!);
    expect(outgoing.every(Number.isFinite)).toBe(true);
    expect(incoming.every(Number.isFinite)).toBe(true);
  });

  test('wire colors are stable and distinct', () => {
    expect(WIRE_OUT_COLOR).not.toBe(WIRE_IN_COLOR);
  });
});
