import React from 'react';
import type { RailView } from './layout.js';
import { type Point, type WireEdge } from './model.js';
import { pinAnchor } from './measure.js';
import { PinRow } from './PinRow.js';
import { WireLayer } from './WireLayer.js';

export interface RailCanvasProps {
  readonly rails: readonly RailView[];
  readonly selection: readonly string[];
  readonly activeId: string | null;
  readonly wires: readonly WireEdge[];
  readonly contentRef: React.RefObject<HTMLDivElement>;
  readonly contentSize: { readonly width: number; readonly height: number };
  readonly onPinPress: (id: string, additive: boolean) => void;
  readonly onPinToggle: (id: string) => void;
  readonly onPinContextMenu: (id: string, event: React.MouseEvent<HTMLButtonElement>) => void;
}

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
 *
 * The view array is part of the anchor effect dependencies: a reorder or
 * expansion can move pins without changing the content size, and stale anchors
 * would leave wires pointing at the old marker positions.
 */
export function RailCanvas({
  rails,
  selection,
  activeId,
  wires,
  contentRef,
  contentSize,
  onPinPress,
  onPinToggle,
  onPinContextMenu,
}: RailCanvasProps) {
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
  }, [contentRef, contentSize.width, contentSize.height, wires, rails]);

  return (
    <>
      <div className="bb-rails">
        {rails.map((rail) => (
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
                    {section.pins.map((pinView) => (
                      <PinRow
                        key={pinView.pin.id}
                        pin={pinView.pin}
                        nodeState={pinView.nodeState}
                        symbols={pinView.symbols}
                        hiddenSymbolCount={pinView.hiddenSymbolCount}
                        selected={selectionSet.has(pinView.pin.id)}
                        active={pinView.pin.id === activeId}
                        register={registerPin}
                        onPress={onPinPress}
                        onToggle={onPinToggle}
                        onContextMenu={onPinContextMenu}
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
