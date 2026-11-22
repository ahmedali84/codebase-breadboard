import React from 'react';
import type {
  BreadboardNodeState,
  BreadboardPin,
  BreadboardSymbol,
} from '../../shared/types.js';
import type { DropPosition } from './layout.js';
import { markerSize } from './model.js';
import { SymbolList } from './SymbolList.js';

/** Shared drag callbacks so memoized pin rows do not take per-render closures. */
export interface PinDragController {
  readonly start: (
    railId: string,
    sectionId: string,
    pinId: string,
    event: React.DragEvent<HTMLElement>,
  ) => void;
  readonly end: () => void;
  readonly over: (
    railId: string,
    sectionId: string,
    pinId: string,
    event: React.DragEvent<HTMLElement>,
  ) => void;
  readonly leave: (pinId: string, event: React.DragEvent<HTMLElement>) => void;
  readonly drop: (
    railId: string,
    sectionId: string,
    pinId: string,
    event: React.DragEvent<HTMLElement>,
  ) => void;
}

export interface PinRowProps {
  readonly pin: BreadboardPin;
  readonly nodeState: BreadboardNodeState;
  readonly symbols: readonly BreadboardSymbol[];
  readonly hiddenSymbolCount: number;
  readonly selected: boolean;
  readonly active: boolean;
  readonly muted: boolean;
  readonly dragging: boolean;
  readonly dropPosition: DropPosition | null;
  readonly railId: string;
  readonly sectionId: string;
  readonly dnd: PinDragController;
  readonly register: (id: string, element: HTMLButtonElement | null) => void;
  readonly onPress: (id: string, additive: boolean) => void;
  readonly onToggle: (id: string) => void;
  readonly onContextMenu: (id: string, event: React.MouseEvent<HTMLButtonElement>) => void;
  readonly symbolSelection: ReadonlySet<string>;
  readonly activeSymbolId: string | null;
  readonly connectedSymbolIds: ReadonlySet<string>;
  readonly muteInactiveSymbols: boolean;
  readonly onSymbolPress: (id: string, additive: boolean) => void;
  readonly onSymbolContextMenu: (
    id: string,
    event: React.MouseEvent<HTMLButtonElement>,
  ) => void;
  readonly registerSymbol: (id: string, element: HTMLButtonElement | null) => void;
}

function pinTitle(pin: BreadboardPin, nodeState: BreadboardNodeState): string {
  const parts = [
    pin.filePath,
    `${pin.symbolCount} symbols · ${pin.outDegree} out / ${pin.inDegree} in`,
  ];
  if (pin.isOrphan) parts.push('orphan (no file-level edges)');
  if (pin.symbols.length > 0) {
    parts.push(nodeState === 'collapsed' ? 'double-click to expand' : 'double-click to collapse');
  }
  parts.push('drag to reorder');
  return parts.join('\n');
}

/**
 * One file pin plus its inline symbols when expanded.
 *
 * The button remains the wire anchor and the collapse target; the inline list is
 * a sibling so the marker stays vertically centered in the fixed 26px row.
 */
const PinRow = React.memo(function PinRow({
  pin,
  nodeState,
  symbols,
  hiddenSymbolCount,
  selected,
  active,
  muted,
  dragging,
  dropPosition,
  railId,
  sectionId,
  dnd,
  register,
  onPress,
  onToggle,
  onContextMenu,
  symbolSelection,
  activeSymbolId,
  connectedSymbolIds,
  muteInactiveSymbols,
  onSymbolPress,
  onSymbolContextMenu,
  registerSymbol,
}: PinRowProps) {
  const size = markerSize(pin.normalizedSize);
  const setRef = React.useCallback(
    (element: HTMLButtonElement | null) => {
      register(pin.id, element);
    },
    [pin.id, register],
  );
  const markerStyle: React.CSSProperties = {
    width: size,
    height: size,
    borderColor: pin.communityColor,
    borderStyle: pin.isOrphan ? 'dashed' : 'solid',
    backgroundColor: pin.isOrphan ? 'transparent' : `${pin.communityColor}33`,
  };
  const unitClass = [
    'bb-pin-unit',
    muted ? 'bb-muted' : '',
    dragging ? 'bb-dragging' : '',
    dropPosition ? `bb-drop-${dropPosition}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={unitClass}
      data-bb-pin-unit={pin.id}
      onDragOver={(event) => {
        dnd.over(railId, sectionId, pin.id, event);
      }}
      onDragLeave={(event) => {
        dnd.leave(pin.id, event);
      }}
      onDrop={(event) => {
        dnd.drop(railId, sectionId, pin.id, event);
      }}
    >
      <button
        type="button"
        className={`bb-pin${pin.isOrphan ? ' bb-pin-orphan' : ''}`}
        aria-pressed={selected}
        aria-expanded={nodeState !== 'collapsed'}
        data-bb-active={active ? 'true' : undefined}
        data-bb-pin={pin.id}
        data-bb-node-state={nodeState}
        title={pinTitle(pin, nodeState)}
        draggable
        ref={setRef}
        onDragStart={(event) => {
          dnd.start(railId, sectionId, pin.id, event);
        }}
        onDragEnd={dnd.end}
        onClick={(event) => {
          onPress(pin.id, event.ctrlKey || event.metaKey);
        }}
        onDoubleClick={() => {
          onToggle(pin.id);
        }}
        onContextMenu={(event) => {
          onContextMenu(pin.id, event);
        }}
      >
        <span className="bb-pin-label">{pin.fileName}</span>
        <span className="bb-pin-slot" data-bb-pin-slot>
          <span className="bb-pin-marker" style={markerStyle} />
        </span>
      </button>
      {nodeState === 'expanded' ? (
        <SymbolList
          symbols={symbols}
          hiddenSymbolCount={hiddenSymbolCount}
          color={pin.communityColor}
          inline
          selectedIds={symbolSelection}
          activeId={activeSymbolId}
          connectedIds={connectedSymbolIds}
          muteInactive={muteInactiveSymbols}
          onPress={onSymbolPress}
          onContextMenu={onSymbolContextMenu}
          register={registerSymbol}
        />
      ) : null}
    </div>
  );
});

export { PinRow };
