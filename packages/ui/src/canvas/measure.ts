import type { Point } from './model.js';

/**
 * Layout-space offset of `element` inside `root`.
 *
 * `offsetLeft`/`offsetTop` are unaffected by the CSS transform used for zoom
 * and by the scroll position, so the measured anchors stay valid while the
 * canvas is panned or scaled. Returns null when the element is not mounted
 * under the given root.
 */
export function offsetWithin(
  element: HTMLElement | null | undefined,
  root: HTMLElement | null | undefined,
): Point | null {
  if (!element || !root) return null;

  let x = 0;
  let y = 0;
  let current: HTMLElement | null = element;
  while (current && current !== root) {
    x += current.offsetLeft;
    y += current.offsetTop;
    current = current.offsetParent as HTMLElement | null;
  }
  return current === root ? { x, y } : null;
}

/**
 * Center of one control (a hidden-rail or folded-section `+` anchor), in canvas
 * content coordinates.
 */
export function elementAnchor(
  element: HTMLElement | null | undefined,
  content: HTMLElement | null | undefined,
): Point | null {
  if (!element || !content) return null;
  const offset = offsetWithin(element, content);
  if (!offset) return null;
  return {
    x: offset.x + element.offsetWidth / 2,
    y: offset.y + element.offsetHeight / 2,
  };
}

/**
 * Center of a pin's marker slot, in canvas content coordinates. The slot is
 * fixed-width and right-aligned, so all markers in a rail share one x; the row
 * height fixes y and keeps pins equally spaced regardless of marker size.
 */
export function pinAnchor(pin: HTMLElement | null | undefined, content: HTMLElement | null | undefined): Point | null {
  if (!pin || !content) return null;
  const slot = pin.querySelector<HTMLElement>('[data-bb-pin-slot]');
  const pinOffset = offsetWithin(pin, content);
  if (!pinOffset) return null;
  const slotOffset = offsetWithin(slot, content);
  return {
    x: slotOffset && slot ? slotOffset.x + slot.offsetWidth / 2 : pinOffset.x + pin.offsetWidth / 2,
    y: pinOffset.y + pin.offsetHeight / 2,
  };
}

/** Center of a symbol row's marker slot, in canvas content coordinates. */
export function symbolAnchor(
  row: HTMLElement | null | undefined,
  content: HTMLElement | null | undefined,
): Point | null {
  if (!row || !content) return null;
  const slot = row.querySelector<HTMLElement>('[data-bb-symbol-slot]');
  const rowOffset = offsetWithin(row, content);
  if (!rowOffset) return null;
  const slotOffset = offsetWithin(slot, content);
  return {
    x: slotOffset && slot ? slotOffset.x + slot.offsetWidth / 2 : rowOffset.x + row.offsetWidth / 2,
    y: rowOffset.y + row.offsetHeight / 2,
  };
}
