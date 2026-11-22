import React from 'react';
import type { BreadboardNodeState, BreadboardPin, BreadboardSymbol } from '../shared/types.js';
import { nodeActionAvailability } from './canvas/node-actions.js';
import { clampMenuPosition } from './menu.js';

export interface PinContextMenuProps {
  readonly pin: BreadboardPin;
  readonly nodeState: BreadboardNodeState;
  /** Pointer position relative to the Breadboard root. */
  readonly point: { readonly x: number; readonly y: number };
  readonly containerSize: { readonly width: number; readonly height: number };
  readonly canPreview: boolean;
  readonly onCopyPath: () => void;
  readonly onExpand: () => void;
  readonly onCollapse: () => void;
  readonly onOpenPreview: () => void;
  readonly onClose: () => void;
}

const MENU_WIDTH = 210;
const MENU_HEIGHT_ESTIMATE = 190;

/**
 * Breadboard-specific pin menu.
 *
 * The shared DSH file context menu is intentionally not used: Expand is a canvas
 * action that must not appear on every file in DSH, and a private menu keeps the
 * plugin free of internal UI package imports.
 */
export function PinContextMenu({
  pin,
  nodeState,
  point,
  containerSize,
  canPreview,
  onCopyPath,
  onExpand,
  onCollapse,
  onOpenPreview,
  onClose,
}: PinContextMenuProps) {
  const menuRef = React.useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = React.useState(() =>
    clampMenuPosition(point, containerSize, {
      width: MENU_WIDTH,
      height: MENU_HEIGHT_ESTIMATE,
    }),
  );

  React.useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const next = clampMenuPosition(
      point,
      containerSize,
      { width: menu.offsetWidth || MENU_WIDTH, height: menu.offsetHeight || MENU_HEIGHT_ESTIMATE },
    );
    setPosition((previous) =>
      previous.left === next.left && previous.top === next.top ? previous : next,
    );
  }, [point, containerSize]);

  React.useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const menu = menuRef.current;
      if (menu && event.target instanceof Node && menu.contains(event.target)) return;
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
    };
    const onBlur = () => onClose();
    const onScroll = () => onClose();

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('scroll', onScroll, true);
    document.addEventListener('wheel', onScroll, true);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('wheel', onScroll, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [onClose]);

  React.useEffect(() => {
    const first = menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)');
    first?.focus({ preventScroll: true });
  }, []);

  const availability = nodeActionAvailability(pin.symbols.length, nodeState);
  const run = (action: () => void) => () => {
    onClose();
    action();
  };

  return (
    <div
      ref={menuRef}
      className="bb-menu"
      role="menu"
      aria-label={`Actions for ${pin.fileName}`}
      data-bb-menu="pin"
      style={{ left: position.left, top: position.top }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <button type="button" role="menuitem" className="bb-menu-item" onClick={run(onCopyPath)}>
        Copy filepath
      </button>
      <div className="bb-menu-sep" role="separator" />
      <button
        type="button"
        role="menuitem"
        className="bb-menu-item"
        disabled={!availability.expand}
        onClick={run(onExpand)}
      >
        Expand
      </button>
      <button
        type="button"
        role="menuitem"
        className="bb-menu-item"
        disabled={!availability.collapse}
        onClick={run(onCollapse)}
      >
        Collapse
      </button>
      <div className="bb-menu-sep" role="separator" />
      <button
        type="button"
        role="menuitem"
        className="bb-menu-item"
        disabled={!canPreview}
        title={canPreview ? undefined : 'Preview is unavailable for this file'}
        onClick={run(onOpenPreview)}
      >
        Preview
      </button>
    </div>
  );
}


export interface SymbolContextMenuProps {
  readonly symbol: BreadboardSymbol;
  readonly point: { readonly x: number; readonly y: number };
  readonly containerSize: { readonly width: number; readonly height: number };
  readonly onPreview: () => void;
  readonly onClose: () => void;
}

const SYMBOL_MENU_WIDTH = 180;
const SYMBOL_MENU_HEIGHT = 44;

/** Symbol menu: Preview is the only action, matching the Active Node Bar. */
export function SymbolContextMenu({
  symbol,
  point,
  containerSize,
  onPreview,
  onClose,
}: SymbolContextMenuProps) {
  const menuRef = React.useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = React.useState(() =>
    clampMenuPosition(point, containerSize, {
      width: SYMBOL_MENU_WIDTH,
      height: SYMBOL_MENU_HEIGHT,
    }),
  );

  React.useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const next = clampMenuPosition(
      point,
      containerSize,
      { width: menu.offsetWidth || SYMBOL_MENU_WIDTH, height: menu.offsetHeight || SYMBOL_MENU_HEIGHT },
    );
    setPosition((previous) =>
      previous.left === next.left && previous.top === next.top ? previous : next,
    );
  }, [point, containerSize]);

  React.useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const menu = menuRef.current;
      if (menu && event.target instanceof Node && menu.contains(event.target)) return;
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
    };
    const onBlur = () => onClose();
    const onScroll = () => onClose();

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('scroll', onScroll, true);
    document.addEventListener('wheel', onScroll, true);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('wheel', onScroll, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [onClose]);

  React.useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }, []);

  return (
    <div
      ref={menuRef}
      className="bb-menu"
      role="menu"
      aria-label={`Actions for ${symbol.label}`}
      data-bb-menu="symbol"
      style={{ left: position.left, top: position.top }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <button
        type="button"
        role="menuitem"
        className="bb-menu-item"
        onClick={() => {
          onClose();
          onPreview();
        }}
      >
        Preview
      </button>
    </div>
  );
}
