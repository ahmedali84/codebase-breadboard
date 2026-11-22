import { describe, expect, test } from 'bun:test';
import { clampMenuPosition } from '../src/client/menu.js';

const container = { width: 320, height: 500 };
const menu = { width: 200, height: 180 };

describe('clampMenuPosition', () => {
  test('keeps a menu inside the panel on every corner', () => {
    expect(clampMenuPosition({ x: 100, y: 200 }, container, menu)).toEqual({ left: 100, top: 200 });
    expect(clampMenuPosition({ x: 310, y: 200 }, container, menu)).toEqual({ left: 114, top: 200 });
    expect(clampMenuPosition({ x: 100, y: 490 }, container, menu)).toEqual({ left: 100, top: 314 });
    expect(clampMenuPosition({ x: 310, y: 490 }, container, menu)).toEqual({ left: 114, top: 314 });
  });

  test('never returns a position above the margin', () => {
    expect(clampMenuPosition({ x: -20, y: -20 }, container, menu)).toEqual({ left: 6, top: 6 });
  });

  test('falls back to the margin when the menu is wider than the panel', () => {
    expect(clampMenuPosition({ x: 50, y: 50 }, { width: 120, height: 100 }, menu)).toEqual({
      left: 6,
      top: 6,
    });
  });
});
