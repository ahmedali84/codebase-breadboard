export interface MenuPoint {
  readonly x: number;
  readonly y: number;
}

export interface MenuBox {
  readonly width: number;
  readonly height: number;
}

export interface MenuPosition {
  readonly left: number;
  readonly top: number;
}

const DEFAULT_MARGIN = 6;

/**
 * Keep a pointer-anchored context menu inside its panel.
 *
 * Coordinates are panel-relative CSS pixels. When the panel is smaller than the
 * menu the margin wins, so the menu starts at the top-left rather than off
 * screen.
 */
export function clampMenuPosition(
  point: MenuPoint,
  container: MenuBox,
  menu: MenuBox,
  margin = DEFAULT_MARGIN,
): MenuPosition {
  const maxLeft = Math.max(margin, container.width - menu.width - margin);
  const maxTop = Math.max(margin, container.height - menu.height - margin);
  return {
    left: Math.min(Math.max(margin, point.x), maxLeft),
    top: Math.min(Math.max(margin, point.y), maxTop),
  };
}
