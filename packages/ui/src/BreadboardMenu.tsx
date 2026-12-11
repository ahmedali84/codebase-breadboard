import React from 'react';
import {
  symbolDisplayName,
  type BreadboardNodeState,
  type BreadboardPin,
  type BreadboardSymbol,
} from '@breadboard/core/shared';
import { nodeActionAvailability } from './canvas/node-actions.js';
import type { ConnectedToggleAction } from './canvas/symbol-wires.js';
import { clampMenuPosition } from './menu.js';

export interface PinCommunityMenuAction {
  readonly label: string;
  readonly isSoleIsolated: boolean;
  readonly hasAnyIsolation: boolean;
  readonly onIsolate: () => void;
  readonly onClearIsolation: () => void;
}

export interface PinContextMenuProps {
  readonly pin: BreadboardPin;
  readonly nodeState: BreadboardNodeState;
  readonly connectedAction: ConnectedToggleAction | null;
  readonly focusMode: boolean;
  readonly canRefocus: boolean;
  readonly collapseProtectedReason: string | null;
  readonly connectedDisabledReason: string | null;
  readonly communityAction?: PinCommunityMenuAction | null;
  /** Pointer position relative to the Breadboard root. */
  readonly point: { readonly x: number; readonly y: number };
  readonly containerSize: { readonly width: number; readonly height: number };
  readonly canPreview: boolean;
  readonly onCopyPath: () => void;
  readonly onExpand: () => void;
  readonly onCollapse: () => void;
  readonly onSelectChildren: () => void;
  readonly onToggleConnected: () => void;
  readonly onFocus: () => void;
  readonly onRefocus: () => void;
  readonly onExitFocus: () => void;
  readonly onOpenPreview: () => void;
  readonly onClose: () => void;
}

const MENU_WIDTH = 210;
const MENU_HEIGHT_ESTIMATE = 310;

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
  connectedAction,
  focusMode,
  canRefocus,
  collapseProtectedReason,
  connectedDisabledReason,
  communityAction = null,
  point,
  containerSize,
  canPreview,
  onCopyPath,
  onExpand,
  onCollapse,
  onSelectChildren,
  onToggleConnected,
  onFocus,
  onRefocus,
  onExitFocus,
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
        disabled={!availability.collapse || collapseProtectedReason !== null}
        title={collapseProtectedReason ?? undefined}
        onClick={run(onCollapse)}
      >
        Collapse
      </button>
      <button
        type="button"
        role="menuitem"
        className="bb-menu-item"
        disabled={focusMode || !availability.selectChildren}
        title={focusMode ? 'Exit Focus mode to select children' : undefined}
        onClick={run(onSelectChildren)}
      >
        Select children
      </button>
      <button
        type="button"
        role="menuitem"
        className="bb-menu-item"
        disabled={connectedDisabledReason !== null || connectedAction === null}
        title={
          connectedDisabledReason ??
          (connectedAction === null ? 'No connected files to expand' : undefined)
        }
        onClick={run(onToggleConnected)}
      >
        {connectedAction === 'collapse' ? 'Collapse connected' : 'Expand connected'}
      </button>
      {focusMode ? (
        <>
          {canRefocus ? (
            <button type="button" role="menuitem" className="bb-menu-item" onClick={run(onRefocus)}>
              Refocus here
            </button>
          ) : null}
          <button type="button" role="menuitem" className="bb-menu-item" onClick={run(onExitFocus)}>
            Exit Focus
          </button>
        </>
      ) : (
        <button type="button" role="menuitem" className="bb-menu-item" onClick={run(onFocus)}>
          Focus
        </button>
      )}
      {communityAction ? (
        <>
          <div className="bb-menu-sep" role="separator" />
          {communityAction.isSoleIsolated ? (
            <button
              type="button"
              role="menuitem"
              className="bb-menu-item"
              onClick={run(communityAction.onClearIsolation)}
            >
              Show all communities
            </button>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                className="bb-menu-item bb-menu-item-truncate"
                title={`Keep "${communityAction.label}" in color and turn other communities grey`}
                onClick={run(communityAction.onIsolate)}
              >
                Isolate &ldquo;{communityAction.label}&rdquo;
              </button>
              {communityAction.hasAnyIsolation ? (
                <button
                  type="button"
                  role="menuitem"
                  className="bb-menu-item"
                  onClick={run(communityAction.onClearIsolation)}
                >
                  Show all communities
                </button>
              ) : null}
            </>
          )}
        </>
      ) : null}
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
  readonly nodeState: BreadboardNodeState;
  readonly connectedAction: ConnectedToggleAction | null;
  readonly focusMode: boolean;
  readonly canRefocus: boolean;
  readonly collapseProtectedReason: string | null;
  readonly connectedDisabledReason: string | null;
  readonly point: { readonly x: number; readonly y: number };
  readonly containerSize: { readonly width: number; readonly height: number };
  readonly onExpand: () => void;
  readonly onCollapse: () => void;
  readonly onSelectChildren: () => void;
  readonly onToggleConnected: () => void;
  readonly onFocus: () => void;
  readonly onRefocus: () => void;
  readonly onExitFocus: () => void;
  readonly onPreview: () => void;
  readonly onClose: () => void;
}

const SYMBOL_MENU_WIDTH = 200;
const SYMBOL_MENU_HEIGHT = 142;
const OWNER_SYMBOL_MENU_HEIGHT = 236;

/**
 * Symbol menu: Expand/Collapse connected and Preview for leaf symbols, plus
 * Expand / Collapse / Select children for owner symbols (e.g. classes with
 * members), matching the pin menu contract.
 */
export function SymbolContextMenu({
  symbol,
  nodeState,
  connectedAction,
  focusMode,
  canRefocus,
  collapseProtectedReason,
  connectedDisabledReason,
  communityAction = null,
  point,
  containerSize,
  onExpand,
  onCollapse,
  onSelectChildren,
  onToggleConnected,
  onFocus,
  onRefocus,
  onExitFocus,
  onPreview,
  onClose,
}: SymbolContextMenuProps) {
  const memberCount = symbol.memberCount ?? 0;
  const isOwner = memberCount > 0;
  const estimatedHeight = isOwner ? OWNER_SYMBOL_MENU_HEIGHT : SYMBOL_MENU_HEIGHT;
  const availability = nodeActionAvailability(memberCount, nodeState);
  const menuRef = React.useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = React.useState(() =>
    clampMenuPosition(point, containerSize, {
      width: SYMBOL_MENU_WIDTH,
      height: estimatedHeight,
    }),
  );

  React.useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const next = clampMenuPosition(
      point,
      containerSize,
      { width: menu.offsetWidth || SYMBOL_MENU_WIDTH, height: menu.offsetHeight || estimatedHeight },
    );
    setPosition((previous) =>
      previous.left === next.left && previous.top === next.top ? previous : next,
    );
  }, [point, containerSize, estimatedHeight]);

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

  const run = (action: () => void) => () => {
    onClose();
    action();
  };

  return (
    <div
      ref={menuRef}
      className="bb-menu"
      role="menu"
      aria-label={`Actions for ${symbolDisplayName(symbol)}`}
      data-bb-menu="symbol"
      style={{ left: position.left, top: position.top }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {isOwner ? (
        <>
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
            disabled={!availability.collapse || collapseProtectedReason !== null}
            title={collapseProtectedReason ?? undefined}
            onClick={run(onCollapse)}
          >
            Collapse
          </button>
          <button
            type="button"
            role="menuitem"
            className="bb-menu-item"
            disabled={focusMode || !availability.selectChildren}
            title={focusMode ? 'Exit Focus mode to select children' : undefined}
            onClick={run(onSelectChildren)}
          >
            Select children
          </button>
        </>
      ) : null}
      <button
        type="button"
        role="menuitem"
        className="bb-menu-item"
        disabled={connectedDisabledReason !== null || connectedAction === null}
        title={
          connectedDisabledReason ??
          (connectedAction === null ? 'No connected files or classes to expand' : undefined)
        }
        onClick={run(onToggleConnected)}
      >
        {connectedAction === 'collapse' ? 'Collapse connected' : 'Expand connected'}
      </button>
      {focusMode ? (
        <>
          {canRefocus ? (
            <button type="button" role="menuitem" className="bb-menu-item" onClick={run(onRefocus)}>
              Refocus here
            </button>
          ) : null}
          <button type="button" role="menuitem" className="bb-menu-item" onClick={run(onExitFocus)}>
            Exit Focus
          </button>
        </>
      ) : (
        <button type="button" role="menuitem" className="bb-menu-item" onClick={run(onFocus)}>
          Focus
        </button>
      )}
      <div className="bb-menu-sep" role="separator" />
      <button
        type="button"
        role="menuitem"
        className="bb-menu-item"
        onClick={run(onPreview)}
      >
        Preview
      </button>
    </div>
  );
}
