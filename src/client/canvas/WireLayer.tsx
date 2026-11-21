import React from 'react';
import {
  buildWirePath,
  WIRE_IN_COLOR,
  WIRE_OUT_COLOR,
  type Point,
  type WireEdge,
} from './model.js';

export interface WireLayerProps {
  readonly wires: readonly WireEdge[];
  readonly anchors: ReadonlyMap<string, Point>;
  readonly width: number;
  readonly height: number;
}

function WireMarker({ id, color }: { readonly id: string; readonly color: string }) {
  return (
    <marker
      id={id}
      viewBox="0 0 8 6"
      refX="7.5"
      refY="3"
      markerWidth="7"
      markerHeight="5"
      orient="auto"
      markerUnits="userSpaceOnUse"
    >
      <path d="M 0 0 L 8 3 L 0 6 Z" fill={color} />
    </marker>
  );
}

/**
 * One SVG overlay above the rails. Only the selected pins' incident edges are
 * painted, and geometry is supplied by the canvas in content coordinates.
 */
export function WireLayer({ wires, anchors, width, height }: WireLayerProps) {
  const rawId = React.useId();
  const idSuffix = rawId.replace(/[^a-zA-Z0-9_-]/g, '') || 'wire';
  const outMarkerId = `bb-arrow-out-${idSuffix}`;
  const inMarkerId = `bb-arrow-in-${idSuffix}`;

  if (wires.length === 0 || width <= 0 || height <= 0) return null;

  let sameRailLane = 0;

  return (
    <svg
      className="bb-wires"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <WireMarker id={outMarkerId} color={WIRE_OUT_COLOR} />
        <WireMarker id={inMarkerId} color={WIRE_IN_COLOR} />
      </defs>
      {wires.map(({ edge, direction }) => {
        const from = anchors.get(edge.source);
        const to = anchors.get(edge.target);
        if (!from || !to) return null;

        const lane = Math.abs(to.x - from.x) < 28 ? sameRailLane++ : 0;
        const path = buildWirePath(from, to, direction, lane % 4);

        return (
          <path
            key={edge.id}
            className={`bb-wire bb-wire-${direction}`}
            d={path}
            markerEnd={`url(#${direction === 'out' ? outMarkerId : inMarkerId})`}
          />
        );
      })}
    </svg>
  );
}
