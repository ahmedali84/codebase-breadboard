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
}

const WIRE_DOT_RADIUS = 3.2;
const MIXED_WIRE_DOT_RADIUS = 4;

function WireDotShape({ x, y, directions }: { readonly x: number; readonly y: number; readonly directions: readonly WireDirection[] }) {
  if (directions.length === 1) {
    return (
      <circle
        className={`bb-wire-dot bb-wire-dot-${directions[0]}`}
        cx={x}
        cy={y}
        r={WIRE_DOT_RADIUS}
      />
    );
  }

  const r = MIXED_WIRE_DOT_RADIUS;
  return (
    <g>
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
 * One SVG overlay above the rails. Only the selected pins' incident edges are
 * painted, and geometry is supplied by the canvas in content coordinates.
 * Each wire ends in a solid dot at its target; direction is carried by the
 * binary wire color, not by arrowheads.
 */
export function WireLayer({ wires, anchors, width, height }: WireLayerProps) {
  if (wires.length === 0 || width <= 0 || height <= 0) return null;

  let sameRailLane = 0;
  const dots = wireDots(
    wires
      .filter((wire) => !isHiddenAnchorId(wire.to))
      .map((wire) => ({ source: wire.from, target: wire.to, direction: wire.direction })),
    anchors,
  );

  return (
    <svg
      className="bb-wires"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      focusable="false"
    >
      {wires.map((wire) => {
        const from = anchors.get(wire.from);
        const to = anchors.get(wire.to);
        if (!from || !to) return null;

        const lane = Math.abs(to.x - from.x) < 28 ? sameRailLane++ : 0;
        const path = buildWirePath(from, to, wire.direction, lane % 4);
        const className = [
          'bb-wire',
          `bb-wire-${wire.direction}`,
          wire.inferred ? 'bb-wire-inferred' : '',
        ]
          .filter(Boolean)
          .join(' ');

        return (
          <g key={wire.id}>
            <path className={className} d={path} />
            {wire.count > 1 && !isHiddenAnchorId(wire.to) ? (
              <text className="bb-wire-count-label" x={to.x + 6} y={to.y - 5}>
                {wire.count}
              </text>
            ) : null}
          </g>
        );
      })}
      {dots.map((dot) => (
        <WireDotShape key={dot.key} x={dot.x} y={dot.y} directions={dot.directions} />
      ))}
    </svg>
  );
}
