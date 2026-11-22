import React from 'react';
import type {
  BreadboardNodeState,
  BreadboardPin,
  BreadboardSymbol,
} from '../../shared/types.js';
import { markerSize } from './model.js';
import { SymbolList } from './SymbolList.js';

export interface PinRowProps {
  readonly pin: BreadboardPin;
  readonly nodeState: BreadboardNodeState;
  readonly symbols: readonly BreadboardSymbol[];
  readonly hiddenSymbolCount: number;
  readonly selected: boolean;
  readonly active: boolean;
  readonly register: (id: string, element: HTMLButtonElement | null) => void;
  readonly onPress: (id: string, additive: boolean) => void;
  readonly onToggle: (id: string) => void;
  readonly onContextMenu: (id: string, event: React.MouseEvent<HTMLButtonElement>) => void;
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
  register,
  onPress,
  onToggle,
  onContextMenu,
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

  return (
    <div className="bb-pin-unit" data-bb-pin-unit={pin.id}>
      <button
        type="button"
        className={`bb-pin${pin.isOrphan ? ' bb-pin-orphan' : ''}`}
        aria-pressed={selected}
        aria-expanded={nodeState !== 'collapsed'}
        data-bb-active={active ? 'true' : undefined}
        data-bb-pin={pin.id}
        data-bb-node-state={nodeState}
        title={pinTitle(pin, nodeState)}
        ref={setRef}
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
        />
      ) : null}
    </div>
  );
});

export { PinRow };
