import type { BreadboardEdge } from '../../shared/types.js';

/**
 * Geometry and selection rules for the Breadboard canvas.
 *
 * Everything in this module is DOM-free so the layout decisions (pin sizing,
 * wire routing, zoom fitting, selection direction) can be unit tested with
 * `bun test`; the components only measure anchors and paint the result.
 */

export const WIRE_OUT_COLOR = '#38bdf8';
export const WIRE_IN_COLOR = '#f59e0b';
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 2.5;
export const ZOOM_STEP = 1.15;
export const MAX_WIRES = 300;

/** The nearest rail gap plus right padding; same-rail wires bow into it. */
const SAME_RAIL_DX = 28;

export type WireDirection = 'out' | 'in';

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface WireEdge {
  readonly edge: BreadboardEdge;
  readonly direction: WireDirection;
}

export interface WireSelection {
  readonly wires: readonly WireEdge[];
  readonly hiddenCount: number;
}

export interface AnchoredScrollInput {
  readonly scrollLeft: number;
  readonly scrollTop: number;
  readonly pointerX: number;
  readonly pointerY: number;
  readonly oldZoom: number;
  readonly newZoom: number;
}

/** Marker edge in CSS pixels: 10px for orphans, up to 20px for god files. */
export function markerSize(normalizedSize: number): number {
  const normalized = Number.isFinite(normalizedSize) ? Math.min(1, Math.max(0, normalizedSize)) : 0;
  return Math.round(10 + 10 * Math.sqrt(normalized));
}

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function fitZoom(
  contentWidth: number,
  contentHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  maxZoom = 1,
  padding = 16,
): number {
  if (!(contentWidth > 0) || !(contentHeight > 0)) return 1;
  const usableWidth = Math.max(1, viewportWidth - padding * 2);
  const usableHeight = Math.max(1, viewportHeight - padding * 2);
  return clampZoom(Math.min(usableWidth / contentWidth, usableHeight / contentHeight, maxZoom));
}

/**
 * Scroll offsets that keep the content point under the pointer fixed when the
 * zoom changes. The viewport scroll is expressed in scaled pixels, hence the
 * division by the old zoom and multiplication by the new one.
 */
export function anchoredScroll(input: AnchoredScrollInput): { scrollLeft: number; scrollTop: number } {
  const oldZoom = input.oldZoom > 0 ? input.oldZoom : 1;
  const newZoom = input.newZoom > 0 ? input.newZoom : 1;
  return {
    scrollLeft: Math.max(0, ((input.scrollLeft + input.pointerX) / oldZoom) * newZoom - input.pointerX),
    scrollTop: Math.max(0, ((input.scrollTop + input.pointerY) / oldZoom) * newZoom - input.pointerY),
  };
}

/**
 * Edges incident to the current selection, deduplicated by edge id.
 *
 * Direction is relative to the active pin when it participates; otherwise the
 * edge follows whichever endpoint is selected (source = out). This keeps the
 * binary in/out colors meaningful for both single and multi-select.
 */
export function selectWireEdges(
  edges: readonly BreadboardEdge[],
  selection: readonly string[],
  activeId: string | null,
  maxWires = MAX_WIRES,
): WireSelection {
  if (selection.length === 0) return { wires: [], hiddenCount: 0 };

  const selected = new Set(selection);
  const wires: WireEdge[] = [];
  let hiddenCount = 0;

  for (const edge of edges) {
    const sourceSelected = selected.has(edge.source);
    const targetSelected = selected.has(edge.target);
    if (!sourceSelected && !targetSelected) continue;

    let direction: WireDirection;
    if (activeId !== null && edge.source === activeId) {
      direction = 'out';
    } else if (activeId !== null && edge.target === activeId) {
      direction = 'in';
    } else {
      direction = sourceSelected ? 'out' : 'in';
    }

    if (wires.length >= maxWires) {
      hiddenCount += 1;
      continue;
    }
    wires.push({ edge, direction });
  }

  return { wires, hiddenCount };
}

function roundCoordinate(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Cubic Bézier from one pin marker to another.
 *
 * Cross-rail wires use horizontal tangents so they leave and enter the markers
 * cleanly, with a small vertical bow that separates an A→B / B→A pair. Pins on
 * the same rail loop into the adjacent gap instead of crossing their own labels.
 */
export function buildWirePath(
  from: Point,
  to: Point,
  direction: WireDirection,
  lane = 0,
): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const start = `${roundCoordinate(from.x)} ${roundCoordinate(from.y)}`;
  const end = `${roundCoordinate(to.x)} ${roundCoordinate(to.y)}`;

  if (Math.abs(dx) < SAME_RAIL_DX) {
    const laneOffset = Math.min(3, Math.max(0, Math.floor(lane))) * 3;
    const bow = 10 + Math.min(6, Math.abs(dy) * 0.04) + laneOffset;
    const controlX = roundCoordinate(from.x + bow);
    const controlX2 = roundCoordinate(to.x + bow);
    return `M ${start} C ${controlX} ${roundCoordinate(from.y)}, ${controlX2} ${roundCoordinate(to.y)}, ${end}`;
  }

  const directionSign = direction === 'out' ? -1 : 1;
  const bow = Math.min(18, Math.max(8, Math.abs(dx) * 0.04)) * directionSign;
  const controlX1 = roundCoordinate(from.x + dx * 0.35);
  const controlX2 = roundCoordinate(from.x + dx * 0.65);
  return `M ${start} C ${controlX1} ${roundCoordinate(from.y + bow)}, ${controlX2} ${roundCoordinate(to.y + bow)}, ${end}`;
}
