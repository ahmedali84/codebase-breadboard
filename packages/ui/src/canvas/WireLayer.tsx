import React from 'react';
import { isHiddenAnchorId } from './layout.js';
import {
  buildWirePath,
  wireDots,
  type CanvasWire,
  type Point,
  type WireDirection,
} from './model.js';

export interface WireLayerProps {
  readonly wires: readonly CanvasWire[];
  readonly anchors: ReadonlyMap<string, Point>;
  readonly width: number;
  readonly height: number;
  /** Optional anchor id currently hovered on the canvas to spotlight its incident wires. */
  readonly hoveredAnchorId?: string | null;
}

const WIRE_DOT_RADIUS = 3.2;
const MIXED_WIRE_DOT_RADIUS = 4;

function WireDotShape({
  x,
  y,
  directions,
  dimmed,
}: {
  readonly x: number;
  readonly y: number;
  readonly directions: readonly WireDirection[];
  readonly dimmed: boolean;
}) {
  const groupClass = dimmed ? 'bb-wire-dot-group bb-wire-dot-dimmed' : 'bb-wire-dot-group';
  if (directions.length === 1) {
    return (
      <g className={groupClass}>
        <circle
          className={`bb-wire-dot bb-wire-dot-${directions[0]}`}
          cx={x}
          cy={y}
          r={WIRE_DOT_RADIUS}
        />
      </g>
    );
  }

  const r = MIXED_WIRE_DOT_RADIUS;
  return (
    <g className={groupClass}>
      <path
        className="bb-wire-dot bb-wire-dot-half-out"
        d={`M ${x} ${y - r} A ${r} ${r} 0 0 0 ${x} ${y + r} Z`}
      />
      <path
        className="bb-wire-dot bb-wire-dot-half-in"
        d={`M ${x} ${y - r} A ${r} ${r} 0 0 1 ${x} ${y + r} Z`}
      />
      <line className="bb-wire-dot-separator" x1={x} y1={y - r} x2={x} y2={y + r} />
    </g>
  );
}

/**
 * Split SVG wire layers in canvas content coordinates:
 *
 * 1. Underlay (`bb-wires-underlay`, `z-index: -1`): curved Bézier strokes sit
 *    behind the rails so pin/symbol text always paints on top and tight label
 *    veils softly dim only the overlapping stroke segments, while resting row
 *    backgrounds (`z-index: -2`) stay behind curves so marker wires remain
 *    unbroken.
 * 2. Overlay (`bb-wires-overlay`, `z-index: 2`): solid target landing dots and
 *    multi-edge count badges stay crisp above markers and hover surfaces.
 *
 * Only the selected nodes' incident edges are painted; direction is carried by
 * the binary wire color, not by arrowheads. When `hoveredAnchorId` participates
 * in a strict subset of rendered wires, those incident wires spotlight while
 * unrelated wires recede cleanly.
 */
export function WireLayer({
  wires,
  anchors,
  width,
  height,
  hoveredAnchorId = null,
}: WireLayerProps) {
  if (wires.length === 0 || width <= 0 || height <= 0) return null;

  let sameRailLane = 0;
  let incidentCount = 0;
  const spotlightTargetKeys = new Set<string>();
  const renderedWires: Array<{
    readonly id: string;
    readonly path: string;
    readonly baseClassName: string;
    readonly count: number;
    readonly to: Point;
    readonly showCount: boolean;
    readonly incident: boolean;
  }> = [];

  for (const wire of wires) {
    const from = anchors.get(wire.from);
    const to = anchors.get(wire.to);
    if (!from || !to) continue;

    const lane = Math.abs(to.x - from.x) < 28 ? sameRailLane++ : 0;
    const path = buildWirePath(from, to, wire.direction, lane % 4);
    const baseClassName = [
      'bb-wire',
      `bb-wire-${wire.direction}`,
      wire.inferred ? 'bb-wire-inferred' : '',
    ]
      .filter(Boolean)
      .join(' ');
    const incident =
      hoveredAnchorId !== null && (wire.from === hoveredAnchorId || wire.to === hoveredAnchorId);
    if (incident) {
      incidentCount += 1;
      if (!isHiddenAnchorId(wire.to)) spotlightTargetKeys.add(wire.to);
    }

    renderedWires.push({
      id: wire.id,
      path,
      baseClassName,
      count: wire.count,
      to,
      showCount: wire.count > 1 && !isHiddenAnchorId(wire.to),
      incident,
    });
  }

  if (renderedWires.length === 0) return null;

  const spotlightActive = incidentCount > 0 && incidentCount < renderedWires.length;
  const dots = wireDots(
    wires
      .filter((wire) => !isHiddenAnchorId(wire.to))
      .map((wire) => ({ source: wire.from, target: wire.to, direction: wire.direction })),
    anchors,
  );
  const countLabels = renderedWires.filter((wire) => wire.showCount);
  const viewBox = `0 0 ${width} ${height}`;

  return (
    <>
      <svg
        className="bb-wires bb-wires-underlay"
        width={width}
        height={height}
        viewBox={viewBox}
        aria-hidden="true"
        focusable="false"
      >
        {renderedWires.map((wire) => {
          const className = spotlightActive
            ? `${wire.baseClassName} ${wire.incident ? 'bb-wire-spotlight' : 'bb-wire-dimmed'}`
            : wire.baseClassName;
          return <path key={wire.id} className={className} d={wire.path} />;
        })}
      </svg>
      {dots.length > 0 || countLabels.length > 0 ? (
        <svg
          className="bb-wires bb-wires-overlay"
          width={width}
          height={height}
          viewBox={viewBox}
          aria-hidden="true"
          focusable="false"
        >
          {dots.map((dot) => (
            <WireDotShape
              key={dot.key}
              x={dot.x}
              y={dot.y}
              directions={dot.directions}
              dimmed={spotlightActive && !spotlightTargetKeys.has(dot.key)}
            />
          ))}
          {countLabels.map((wire) => (
            <text
              key={wire.id}
              className={
                spotlightActive && !wire.incident
                  ? 'bb-wire-count-label bb-wire-count-dimmed'
                  : 'bb-wire-count-label'
              }
              x={wire.to.x + 6}
              y={wire.to.y - 5}
            >
              {wire.count}
            </text>
          ))}
        </svg>
      ) : null}
    </>
  );
}
