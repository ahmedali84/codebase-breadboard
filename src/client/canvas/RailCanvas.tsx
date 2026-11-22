import React from 'react';
import type { DropPosition, RailView } from './layout.js';
import { type Point, type WireEdge } from './model.js';
import { pinAnchor } from './measure.js';
import { PinRow, type PinDragController } from './PinRow.js';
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
  readonly onReorderRail: (fromId: string, toId: string, position: DropPosition) => void;
  readonly onReorderPin: (
    railId: string,
    sectionId: string,
    fromId: string,
    toId: string,
    position: DropPosition,
  ) => void;
}

interface PinDrag {
  readonly railId: string;
  readonly sectionId: string;
  readonly pinId: string;
}

interface PinDrop {
  readonly pinId: string;
  readonly position: DropPosition;
}

interface RailDrop {
  readonly railId: string;
  readonly position: DropPosition;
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

function horizontalDropPosition(event: React.DragEvent<HTMLElement>): DropPosition {
  const rect = event.currentTarget.getBoundingClientRect();
  return event.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
}

function verticalDropPosition(event: React.DragEvent<HTMLElement>): DropPosition {
  const row = event.currentTarget.querySelector<HTMLElement>('.bb-pin') ?? event.currentTarget;
  const rect = row.getBoundingClientRect();
  return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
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
  onReorderRail,
  onReorderPin,
}: RailCanvasProps) {
  const pinElements = React.useRef(new Map<string, HTMLButtonElement>());
  const [anchors, setAnchors] = React.useState<ReadonlyMap<string, Point>>(() => new Map());
  const [draggedRailId, setDraggedRailId] = React.useState<string | null>(null);
  const [railDrop, setRailDrop] = React.useState<RailDrop | null>(null);
  const [pinDrag, setPinDrag] = React.useState<PinDrag | null>(null);
  const [pinDrop, setPinDrop] = React.useState<PinDrop | null>(null);
  const pinDragRef = React.useRef<PinDrag | null>(null);

  const registerPin = React.useCallback((id: string, element: HTMLButtonElement | null) => {
    if (element) pinElements.current.set(id, element);
    else pinElements.current.delete(id);
  }, []);

  const selectionSet = React.useMemo(() => new Set(selection), [selection]);

  const resetDrag = React.useCallback(() => {
    pinDragRef.current = null;
    setDraggedRailId(null);
    setRailDrop(null);
    setPinDrag(null);
    setPinDrop(null);
  }, []);

  const pinDnd = React.useMemo<PinDragController>(
    () => ({
      start(railId, sectionId, pinId, event) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', pinId);
        const drag = { railId, sectionId, pinId };
        pinDragRef.current = drag;
        setDraggedRailId(null);
        setRailDrop(null);
        setPinDrop(null);
        setPinDrag(drag);
      },
      end: resetDrag,
      over(railId, sectionId, pinId, event) {
        const drag = pinDragRef.current;
        if (!drag || drag.railId !== railId || drag.sectionId !== sectionId || drag.pinId === pinId) {
          return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const position = verticalDropPosition(event);
        setPinDrop((previous) =>
          previous?.pinId === pinId && previous.position === position
            ? previous
            : { pinId, position },
        );
      },
      leave(pinId, event) {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setPinDrop((previous) => (previous?.pinId === pinId ? null : previous));
      },
      drop(railId, sectionId, pinId, event) {
        const drag = pinDragRef.current;
        if (!drag || drag.railId !== railId || drag.sectionId !== sectionId || drag.pinId === pinId) {
          return;
        }
        event.preventDefault();
        onReorderPin(drag.railId, drag.sectionId, drag.pinId, pinId, verticalDropPosition(event));
        resetDrag();
      },
    }),
    [onReorderPin, resetDrag],
  );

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
        {rails.map((rail) => {
          const railDropPosition =
            draggedRailId && railDrop?.railId === rail.id ? railDrop.position : null;
          const railClass = [
            'bb-rail',
            draggedRailId === rail.id ? 'bb-dragging' : '',
            railDropPosition ? `bb-drop-${railDropPosition}` : '',
          ]
            .filter(Boolean)
            .join(' ');

          return (
            <div
              className={railClass}
              key={rail.id}
              data-bb-rail={rail.id}
              onDragOver={(event) => {
                if (!draggedRailId || draggedRailId === rail.id) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                const position = horizontalDropPosition(event);
                setRailDrop((previous) =>
                  previous?.railId === rail.id && previous.position === position
                    ? previous
                    : { railId: rail.id, position },
                );
              }}
              onDragLeave={(event) => {
                if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                setRailDrop((previous) => (previous?.railId === rail.id ? null : previous));
              }}
              onDrop={(event) => {
                if (!draggedRailId || draggedRailId === rail.id) return;
                event.preventDefault();
                onReorderRail(draggedRailId, rail.id, horizontalDropPosition(event));
                resetDrag();
              }}
            >
              <div
                className="bb-rail-head"
                draggable
                title={`${rail.fileCount} files · ${rail.symbolCount} symbols · ${rail.orphanCount} orphans · drag to reorder`}
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', rail.id);
                  pinDragRef.current = null;
                  setPinDrag(null);
                  setPinDrop(null);
                  setRailDrop(null);
                  setDraggedRailId(rail.id);
                }}
                onDragEnd={resetDrag}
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
                      {section.pins.map((pinView) => {
                        const pinDropPosition =
                          pinDrag &&
                          pinDrag.railId === rail.id &&
                          pinDrag.sectionId === section.id &&
                          pinDrop?.pinId === pinView.pin.id
                            ? pinDrop.position
                            : null;

                        return (
                          <PinRow
                            key={pinView.pin.id}
                            pin={pinView.pin}
                            nodeState={pinView.nodeState}
                            symbols={pinView.symbols}
                            hiddenSymbolCount={pinView.hiddenSymbolCount}
                            selected={selectionSet.has(pinView.pin.id)}
                            active={pinView.pin.id === activeId}
                            dragging={pinDrag?.pinId === pinView.pin.id}
                            dropPosition={pinDropPosition}
                            railId={rail.id}
                            sectionId={section.id}
                            dnd={pinDnd}
                            register={registerPin}
                            onPress={onPinPress}
                            onToggle={onPinToggle}
                            onContextMenu={onPinContextMenu}
                          />
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <WireLayer wires={wires} anchors={anchors} width={contentSize.width} height={contentSize.height} />
    </>
  );
}
