import type { BreadboardEdge } from '@breadboard/core/shared';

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

/** One painted wire between visible pin or hidden `+` anchors. */
export interface CanvasWire {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly direction: WireDirection;
  /** Number of selected edges aggregated onto this wire. */
  readonly count: number;
  /** Inferred edges use a dashed stroke. */
  readonly inferred: boolean;
}

/** Minimal endpoint pair for dot placement. */
export interface WireEndpoints {
  readonly source: string;
  readonly target: string;
  readonly direction: WireDirection;
}

export interface WireSelection {
  readonly wires: readonly WireEdge[];
  readonly hiddenCount: number;
}

/** A solid plug at the landing end of one or more wires. */
export interface WireDot {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  /** `[out]`, `[in]`, or `[out, in]` when both land on this target. */
  readonly directions: readonly WireDirection[];
}

export interface AnchoredScrollInput {
  readonly scrollLeft: number;
  readonly scrollTop: number;
  readonly pointerX: number;
  readonly pointerY: number;
  readonly oldZoom: number;
  readonly newZoom: number;
}

export interface CenteredScrollInput {
  readonly point: Point;
  readonly zoom: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  /** Extra top clearance (in viewport px) so floating overlays do not cover the target. */
  readonly topInset?: number;
}

export interface CanvasScrollTarget {
  readonly key: string;
  readonly nonce: number;
  readonly topInset: number;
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
 * Scroll offsets that center a content-space point inside the viewport at the
 * current zoom without modifying zoom, leaving room below any top overlay.
 */
export function centeredScroll(input: CenteredScrollInput): { scrollLeft: number; scrollTop: number } {
  const zoom = input.zoom > 0 ? input.zoom : 1;
  const topInset = Math.max(0, Math.min(input.topInset ?? 0, input.viewportHeight * 0.6));
  const visibleHeight = Math.max(40, input.viewportHeight - topInset);
  return {
    scrollLeft: Math.max(0, input.point.x * zoom - input.viewportWidth / 2),
    scrollTop: Math.max(0, input.point.y * zoom - (topInset + visibleHeight / 2)),
  };
}

/** Scroll target key for the node currently shown in the Active Node Bar. */
export function activeNodeScrollKey(
  pinId: string | null | undefined,
  symbolId: string | null | undefined,
): string | null {
  if (symbolId) return `symbol:${symbolId}`;
  if (pinId) return `file:${pinId}`;
  return null;
}

/** Scroll target key for the active seed of a Focus session. */
export function focusSeedScrollKey(
  session: { readonly mode: 'files' | 'symbols'; readonly activeSeedId: string } | null | undefined,
): string | null {
  if (!session) return null;
  return session.mode === 'symbols'
    ? `symbol:${session.activeSeedId}`
    : `file:${session.activeSeedId}`;
}

/**
 * Pick the newest pending scroll target between graph search and explicit
 * Center requests. Both share one monotonic nonce counter; returning the higher
 * nonce prevents an older source from hijacking a newer request.
 */
export function resolveCanvasScrollTarget(
  searchTarget: CanvasScrollTarget | null,
  centerTarget: CanvasScrollTarget | null,
): CanvasScrollTarget | null {
  if (!searchTarget) return centerTarget;
  if (!centerTarget) return searchTarget;
  return centerTarget.nonce >= searchTarget.nonce ? centerTarget : searchTarget;
}

/**
 * Direct file-level neighbors of the current selection.
 *
 * These pins stay unmuted even when they are not selected, so every visible
 * wire endpoint remains legible instead of fading into the background.
 */
export function connectedPinIds(
  edges: readonly BreadboardEdge[],
  selection: readonly string[],
): ReadonlySet<string> {
  const selected = new Set(selection);
  const connected = new Set<string>();
  if (selected.size === 0) return connected;

  for (const edge of edges) {
    if (selected.has(edge.source)) connected.add(edge.target);
    if (selected.has(edge.target)) connected.add(edge.source);
  }
  for (const id of selected) connected.delete(id);
  return connected;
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

/**
 * Map selected pin edges onto visible pin or hidden `+` anchors.
 *
 * Edges that collapse onto the same anchor pair and direction become one wire
 * with a count, so a folded section or hidden rail is one landing instead of a
 * duplicate stack. Both endpoints hidden cannot be painted; those are skipped.
 */
export function groupCanvasWires(
  wires: readonly WireEdge[],
  anchorFor: (pinId: string) => string,
  isHiddenAnchor: (anchorId: string) => boolean,
): readonly CanvasWire[] {
  const groups = new Map<string, { from: string; to: string; direction: WireDirection; count: number }>();

  for (const { edge, direction } of wires) {
    const from = anchorFor(edge.source);
    const to = anchorFor(edge.target);
    if (from === to) continue;
    if (isHiddenAnchor(from) && isHiddenAnchor(to)) continue;

    const key = `${from}\u0000${to}\u0000${direction}`;
    const existing = groups.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      groups.set(key, { from, to, direction, count: 1 });
    }
  }

  return [...groups.entries()].map(([key, group]) => ({
    id: key,
    from: group.from,
    to: group.to,
    direction: group.direction,
    count: group.count,
    inferred: false,
  }));
}

/**
 * One solid plug per target, at the target's marker center.
 *
 * Target-end dots replace arrowheads: the dot marks where the wire lands while
 * the wire color keeps the active node's outgoing/incoming direction readable.
 * A busy hub stays one marker: the renderer splits it into halves when both
 * directions land there instead of stacking ambiguous dots.
 */
export function wireDots(
  wires: readonly WireEndpoints[],
  anchors: ReadonlyMap<string, Point>,
): readonly WireDot[] {
  const groups = new Map<string, { x: number; y: number; directions: Set<WireDirection> }>();
  for (const { source, target, direction } of wires) {
    const sourceAnchor = anchors.get(source);
    const targetAnchor = anchors.get(target);
    if (!sourceAnchor || !targetAnchor) continue;

    let group = groups.get(target);
    if (!group) {
      group = { x: targetAnchor.x, y: targetAnchor.y, directions: new Set() };
      groups.set(target, group);
    }
    group.directions.add(direction);
  }

  return [...groups.entries()].map(([key, group]) => ({
    key,
    x: group.x,
    y: group.y,
    directions:
      group.directions.size > 1
        ? (['out', 'in'] as const)
        : group.directions.has('out')
          ? (['out'] as const)
          : (['in'] as const),
  }));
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
