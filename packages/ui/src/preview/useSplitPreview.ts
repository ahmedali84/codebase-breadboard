import React from 'react';

const DEFAULT_WIDTH_PCT = 44;
const MIN_WIDTH_PCT = 26;
const MAX_WIDTH_PCT = 72;

function readStoredWidth(storageKey: string): number {
  try {
    const raw = window.localStorage.getItem(storageKey);
    const num = Number(raw);
    if (Number.isFinite(num) && num >= MIN_WIDTH_PCT && num <= MAX_WIDTH_PCT) {
      return num;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_WIDTH_PCT;
}

export interface SplitPreviewController {
  readonly widthPct: number;
  readonly dragging: boolean;
  readonly frameRef: React.RefObject<HTMLDivElement | null>;
  readonly onSplitterPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
}

/**
 * Shared pointer-drag split-pane width state with localStorage persistence.
 * Used identically by `hosts/standalone` and `hosts/demo`.
 */
export function useSplitPreview(storageKey: string): SplitPreviewController {
  const [widthPct, setWidthPct] = React.useState<number>(() => readStoredWidth(storageKey));
  const [dragging, setDragging] = React.useState<boolean>(false);
  const frameRef = React.useRef<HTMLDivElement | null>(null);

  const onSplitterPointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const frame = frameRef.current;
      if (!frame) return;
      event.preventDefault();
      setDragging(true);

      const updateFromClientX = (clientX: number) => {
        const rect = frame.getBoundingClientRect();
        if (rect.width <= 0) return;
        const pct = ((rect.right - clientX) / rect.width) * 100;
        const clamped = Math.max(MIN_WIDTH_PCT, Math.min(MAX_WIDTH_PCT, Math.round(pct * 10) / 10));
        setWidthPct(clamped);
        try {
          window.localStorage.setItem(storageKey, String(clamped));
        } catch {
          // ignore storage errors
        }
      };

      const onMove = (moveEvent: PointerEvent) => updateFromClientX(moveEvent.clientX);
      const onUp = () => {
        setDragging(false);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [storageKey],
  );

  return {
    widthPct,
    dragging,
    frameRef,
    onSplitterPointerDown,
  };
}
