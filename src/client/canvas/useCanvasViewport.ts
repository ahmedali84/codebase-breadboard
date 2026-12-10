import React from 'react';
import {
  anchoredScroll,
  clampZoom,
  fitZoom,
  MAX_ZOOM,
  MIN_ZOOM,
  ZOOM_STEP,
  type Point,
} from './model.js';

export interface CanvasSize {
  readonly width: number;
  readonly height: number;
}

type PendingScroll =
  | { readonly kind: 'origin' }
  | {
      readonly kind: 'anchor';
      readonly pointerX: number;
      readonly pointerY: number;
      readonly oldZoom: number;
      readonly scrollLeft: number;
      readonly scrollTop: number;
    };

export interface ScrollToPointOptions {
  /** Extra top clearance (in viewport px) so floating overlays do not cover the target. */
  readonly topInset?: number;
  readonly behavior?: ScrollBehavior;
}

export interface CanvasViewport {
  readonly viewportRef: React.RefObject<HTMLDivElement>;
  readonly contentRef: React.RefObject<HTMLDivElement>;
  readonly zoom: number;
  readonly contentSize: CanvasSize;
  readonly spacerStyle: React.CSSProperties;
  readonly contentStyle: React.CSSProperties;
  readonly canZoomIn: boolean;
  readonly canZoomOut: boolean;
  readonly zoomIn: () => void;
  readonly zoomOut: () => void;
  readonly resetZoom: () => void;
  readonly fit: () => void;
  readonly reset: () => void;
  readonly scrollToPoint: (point: Point, options?: ScrollToPointOptions) => void;
}

const ROUND_ZOOM_EPSILON = 0.0001;

/**
 * Scroll and zoom state for the canvas.
 *
 * The content is scaled with a transform, and a sibling spacer carries the
 * scaled size so the native scroll area still matches what the user sees.
 * Wheel zoom is anchored at the pointer; buttons zoom at the viewport center.
 */
export function useCanvasViewport(enabled: boolean): CanvasViewport {
  const viewportRef = React.useRef<HTMLDivElement | null>(null);
  const contentRef = React.useRef<HTMLDivElement | null>(null);

  const [zoom, setZoom] = React.useState(1);
  const [contentSize, setContentSize] = React.useState<CanvasSize>({ width: 0, height: 0 });

  const zoomRef = React.useRef(1);
  const contentSizeRef = React.useRef<CanvasSize>({ width: 0, height: 0 });
  const pendingScrollRef = React.useRef<PendingScroll | null>(null);

  const setZoomValue = React.useCallback((next: number) => {
    zoomRef.current = next;
    setZoom(next);
  }, []);

  const viewportCenter = React.useCallback((): Point | undefined => {
    const viewport = viewportRef.current;
    if (!viewport) return undefined;
    return { x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 };
  }, []);

  const applyZoom = React.useCallback(
    (nextRaw: number, anchor?: Point) => {
      const next = clampZoom(nextRaw);
      const current = zoomRef.current;
      if (Math.abs(next - current) < ROUND_ZOOM_EPSILON) return;

      const viewport = viewportRef.current;
      if (viewport && anchor) {
        pendingScrollRef.current = {
          kind: 'anchor',
          pointerX: anchor.x,
          pointerY: anchor.y,
          oldZoom: current,
          scrollLeft: viewport.scrollLeft,
          scrollTop: viewport.scrollTop,
        };
      } else {
        pendingScrollRef.current = { kind: 'origin' };
      }
      setZoomValue(next);
    },
    [setZoomValue],
  );

  React.useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const pending = pendingScrollRef.current;
    if (!viewport || !pending) return;
    pendingScrollRef.current = null;

    if (pending.kind === 'origin') {
      viewport.scrollLeft = 0;
      viewport.scrollTop = 0;
      return;
    }

    const next = anchoredScroll({
      scrollLeft: pending.scrollLeft,
      scrollTop: pending.scrollTop,
      pointerX: pending.pointerX,
      pointerY: pending.pointerY,
      oldZoom: pending.oldZoom,
      newZoom: zoomRef.current,
    });
    viewport.scrollLeft = next.scrollLeft;
    viewport.scrollTop = next.scrollTop;
  }, [zoom]);

  React.useLayoutEffect(() => {
    if (!enabled) return;
    const content = contentRef.current;
    if (!content) return;

    const measure = () => {
      const next: CanvasSize = {
        width: Math.ceil(content.offsetWidth),
        height: Math.ceil(content.offsetHeight),
      };
      const previous = contentSizeRef.current;
      if (next.width === previous.width && next.height === previous.height) return;
      contentSizeRef.current = next;
      setContentSize(next);
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => observer.disconnect();
  }, [enabled]);

  React.useEffect(() => {
    if (!enabled) return;
    const viewport = viewportRef.current;
    if (!viewport) return;

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        const delta = event.deltaY < 0 ? 1 : event.deltaY > 0 ? -1 : 0;
        if (delta === 0) return;
        event.preventDefault();
        const rect = viewport.getBoundingClientRect();
        applyZoom(zoomRef.current * (delta > 0 ? ZOOM_STEP : 1 / ZOOM_STEP), {
          x: event.clientX - rect.left,
          y: event.clientY - rect.top,
        });
        return;
      }

      if (event.shiftKey) {
        event.preventDefault();
        const amount = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
        if (amount !== 0) viewport.scrollLeft += amount;
      }
    };

    viewport.addEventListener('wheel', onWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', onWheel);
  }, [enabled, applyZoom]);

  const zoomIn = React.useCallback(() => {
    applyZoom(zoomRef.current * ZOOM_STEP, viewportCenter());
  }, [applyZoom, viewportCenter]);

  const zoomOut = React.useCallback(() => {
    applyZoom(zoomRef.current / ZOOM_STEP, viewportCenter());
  }, [applyZoom, viewportCenter]);

  const resetZoom = React.useCallback(() => {
    applyZoom(1, viewportCenter());
  }, [applyZoom, viewportCenter]);

  const fit = React.useCallback(() => {
    const viewport = viewportRef.current;
    const size = contentSizeRef.current;
    if (!viewport || size.width <= 0 || size.height <= 0) return;

    const next = fitZoom(size.width, size.height, viewport.clientWidth, viewport.clientHeight);
    if (Math.abs(next - zoomRef.current) < ROUND_ZOOM_EPSILON) {
      viewport.scrollLeft = 0;
      viewport.scrollTop = 0;
      return;
    }
    pendingScrollRef.current = { kind: 'origin' };
    setZoomValue(next);
  }, [setZoomValue]);

  const reset = React.useCallback(() => {
    pendingScrollRef.current = { kind: 'origin' };
    if (Math.abs(zoomRef.current - 1) >= ROUND_ZOOM_EPSILON) setZoomValue(1);
    const viewport = viewportRef.current;
    if (viewport) {
      viewport.scrollLeft = 0;
      viewport.scrollTop = 0;
    }
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        const nextViewport = viewportRef.current;
        if (nextViewport) {
          nextViewport.scrollLeft = 0;
          nextViewport.scrollTop = 0;
        }
      });
    }
  }, [setZoomValue]);

  const scrollToPoint = React.useCallback(
    (point: Point, options?: ScrollToPointOptions) => {
      const viewport = viewportRef.current;
      const content = contentRef.current;
      if (!viewport) return;

      const performScroll = () => {
        const currentViewport = viewportRef.current;
        if (!currentViewport) return;
        const currentZoom = zoomRef.current;
        const topInset = Math.max(0, Math.min(options?.topInset ?? 0, currentViewport.clientHeight * 0.6));
        const visibleHeight = Math.max(40, currentViewport.clientHeight - topInset);
        const targetLeft = Math.max(0, point.x * currentZoom - currentViewport.clientWidth / 2);
        const targetTop = Math.max(0, point.y * currentZoom - (topInset + visibleHeight / 2));
        if (typeof currentViewport.scrollTo === 'function') {
          currentViewport.scrollTo({
            left: targetLeft,
            top: targetTop,
            behavior: options?.behavior ?? 'smooth',
          });
        } else {
          currentViewport.scrollLeft = targetLeft;
          currentViewport.scrollTop = targetTop;
        }
      };

      // If an ephemeral peek just expanded the content beyond the spacer's last
      // measured size, update contentSize and scroll on the next frame once the
      // spacer matches so the browser does not clamp the scroll target.
      if (content) {
        const measuredWidth = Math.ceil(content.offsetWidth);
        const measuredHeight = Math.ceil(content.offsetHeight);
        const previous = contentSizeRef.current;
        if (measuredWidth > previous.width || measuredHeight > previous.height) {
          const nextSize = { width: measuredWidth, height: measuredHeight };
          contentSizeRef.current = nextSize;
          setContentSize(nextSize);
          if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
            window.requestAnimationFrame(performScroll);
            return;
          }
        }
      }

      performScroll();
    },
    [],
  );

  const spacerStyle: React.CSSProperties = {
    width: contentSize.width > 0 ? Math.ceil(contentSize.width * zoom) : 0,
    height: contentSize.height > 0 ? Math.ceil(contentSize.height * zoom) : 0,
  };

  const contentStyle: React.CSSProperties = {
    transform: `scale(${zoom})`,
    transformOrigin: '0 0',
  };

  return {
    viewportRef,
    contentRef,
    zoom,
    contentSize,
    spacerStyle,
    contentStyle,
    canZoomIn: zoom < MAX_ZOOM - ROUND_ZOOM_EPSILON,
    canZoomOut: zoom > MIN_ZOOM + ROUND_ZOOM_EPSILON,
    zoomIn,
    zoomOut,
    resetZoom,
    fit,
    reset,
    scrollToPoint,
  };
}
