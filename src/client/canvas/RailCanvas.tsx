import React from 'react';
import type { BreadboardPin, ProjectedGraph } from '../../shared/types.js';
import { markerSize, type Point, type WireEdge } from './model.js';
import { pinAnchor } from './measure.js';
import { WireLayer } from './WireLayer.js';

export interface RailCanvasProps {
  readonly graph: ProjectedGraph;
  readonly selection: readonly string[];
  readonly activeId: string | null;
  readonly wires: readonly WireEdge[];
  readonly contentRef: React.RefObject<HTMLDivElement>;
  readonly contentSize: { readonly width: number; readonly height: number };
  readonly onPinPress: (id: string, additive: boolean) => void;
}

interface PinRowProps {
  readonly pin: BreadboardPin;
  readonly selected: boolean;
  readonly active: boolean;
  readonly register: (id: string, element: HTMLButtonElement | null) => void;
  readonly onPress: (id: string, additive: boolean) => void;
}

function pinTitle(pin: BreadboardPin): string {
  const parts = [
    pin.filePath,
    `${pin.symbolCount} symbols · ${pin.outDegree} out / ${pin.inDegree} in`,
  ];
  if (pin.isOrphan) parts.push('orphan (no file-level edges)');
  return parts.join('\n');
}

const PinRow = React.memo(function PinRow({ pin, selected, active, register, onPress }: PinRowProps) {
  const size = markerSize(pin.normalizedSize);
  const markerStyle: React.CSSProperties = {
    width: size,
    height: size,
    borderColor: pin.communityColor,
    borderStyle: pin.isOrphan ? 'dashed' : 'solid',
    backgroundColor: pin.isOrphan ? 'transparent' : `${pin.communityColor}33`,
  };

  return (
    <button
      type="button"
      className={`bb-pin${pin.isOrphan ? ' bb-pin-orphan' : ''}`}
      aria-pressed={selected}
      data-bb-active={active ? 'true' : undefined}
      data-bb-pin={pin.id}
      title={pinTitle(pin)}
      ref={(element) => {
        register(pin.id, element);
      }}
      onClick={(event) => {
        onPress(pin.id, event.ctrlKey || event.metaKey);
      }}
    >
      <span className="bb-pin-label">{pin.fileName}</span>
      <span className="bb-pin-slot" data-bb-pin-slot>
        <span className="bb-pin-marker" style={markerStyle} />
      </span>
    </button>
  );
});

function anchorsEqual(a: ReadonlyMap<string, Point>, b: ReadonlyMap<string, Point>): boolean {
  if (a.size !== b.size) return false;
  for (const [id, point] of a) {
    const other = b.get(id);
    if (!other || Math.abs(other.x - point.x) > 0.5 || Math.abs(other.y - point.y) > 0.5) return false;
  }
  return true;
}

function railLabel(railId: string, label: string): string {
  return railId === '(root)' ? 'root' : label;
}

/**
 * Rails, subdir sections and pins in content coordinates. The parent owns the
 * scroll viewport and zoom; this component measures the marker slots for the
 * current wires and paints the overlay above the rails.
 */
export function RailCanvas({ graph, selection, activeId, wires, contentRef, contentSize, onPinPress }: RailCanvasProps) {
  const pinElements = React.useRef(new Map<string, HTMLButtonElement>());
  const [anchors, setAnchors] = React.useState<ReadonlyMap<string, Point>>(() => new Map());

  const registerPin = React.useCallback((id: string, element: HTMLButtonElement | null) => {
    if (element) pinElements.current.set(id, element);
    else pinElements.current.delete(id);
  }, []);

  const selectionSet = React.useMemo(() => new Set(selection), [selection]);

  React.useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content || contentSize.width <= 0 || contentSize.height <= 0) {
      setAnchors((previous) => (previous.size === 0 ? previous : new Map()));
      return;
    }

    const ids = new Set<string>();
    for (const { edge } of wires) {
      ids.add(edge.source);
      ids.add(edge.target);
    }

    const next = new Map<string, Point>();
    for (const id of ids) {
      const element = pinElements.current.get(id);
      if (!element) continue;
      const anchor = pinAnchor(element, content);
      if (anchor) next.set(id, anchor);
    }

    setAnchors((previous) => (anchorsEqual(previous, next) ? previous : next));
  }, [contentRef, contentSize.width, contentSize.height, wires, graph]);

  return (
    <>
      <div className="bb-rails">
        {graph.rails.map((rail) => (
          <div className="bb-rail" key={rail.id} data-bb-rail={rail.id}>
            <div
              className="bb-rail-head"
              title={`${rail.fileCount} files · ${rail.symbolCount} symbols · ${rail.orphanCount} orphans`}
            >
              <span className="bb-rail-name">{railLabel(rail.id, rail.label)}</span>
              <span className="bb-rail-count">{rail.fileCount}</span>
            </div>
            <div className="bb-rail-body">
              {rail.sections.map((section) => (
                <div className="bb-section" key={section.id}>
                  {section.label ? (
                    <div className="bb-section-head" title={section.label}>
                      /{section.label}
                    </div>
                  ) : null}
                  <div className="bb-pins">
                    {section.pins.map((pin) => (
                      <PinRow
                        key={pin.id}
                        pin={pin}
                        selected={selectionSet.has(pin.id)}
                        active={pin.id === activeId}
                        register={registerPin}
                        onPress={onPinPress}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <WireLayer wires={wires} anchors={anchors} width={contentSize.width} height={contentSize.height} />
    </>
  );
}
