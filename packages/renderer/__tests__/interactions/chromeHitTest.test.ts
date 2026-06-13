import { describe, it, expect } from 'vitest';
import { hitTestHandles, type SelectionHitGeometry } from '../../src/interactions/helpers/chromeHitTest';
import { SELECTION_HANDLE_SIZE, SELECTION_ROTATE_ZONE } from '../../src/config';

// A simple unrotated 100×60 box at screen (10,10). Handles are the 8 named
// screen points; corners carry their outward unit vector for the rotate arc.
function geometry(): SelectionHitGeometry {
  const x = 10;
  const y = 10;
  const w = 100;
  const h = 60;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const corner = (px: number, py: number) => {
    const dx = px - cx;
    const dy = py - cy;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    return { pos: { x: px, y: py }, outX: dx / len, outY: dy / len };
  };
  return {
    handles: [
      { position: 'nw', screenX: x, screenY: y },
      { position: 'ne', screenX: x + w, screenY: y },
      { position: 'se', screenX: x + w, screenY: y + h },
      { position: 'sw', screenX: x, screenY: y + h },
    ],
    corners: [
      corner(x, y),
      corner(x + w, y),
      corner(x + w, y + h),
      corner(x, y + h),
    ],
  };
}

describe('hitTestHandles', () => {
  it('hits a handle when the point is within the handle radius', () => {
    const hit = hitTestHandles(10, 10, geometry());
    expect(hit).toEqual({ type: 'handle', position: 'nw' });
  });

  it('returns null when far from any handle or corner', () => {
    const hit = hitTestHandles(60, 40, geometry());
    expect(hit).toBeNull();
  });

  it('detects the rotation arc just outside a corner', () => {
    // Diagonally outward from the nw corner (10,10), past the handle radius
    // but within the rotate zone.
    const offset = SELECTION_HANDLE_SIZE / 2 + SELECTION_ROTATE_ZONE / 2;
    const d = offset / Math.SQRT2;
    const hit = hitTestHandles(10 - d, 10 - d, geometry());
    expect(hit).toEqual({ type: 'rotate' });
  });

  it('prefers a handle hit over the rotate arc', () => {
    // Exactly on the corner → handle wins.
    const hit = hitTestHandles(110, 10, geometry());
    expect(hit).toEqual({ type: 'handle', position: 'ne' });
  });

  it('returns null with no handles and no corners', () => {
    expect(hitTestHandles(0, 0, { handles: [], corners: [] })).toBeNull();
  });
});
