import { describe, it, expect } from 'vitest';
import {
  MIN_ZOOM,
  MAX_ZOOM,
  ZOOM_LEVELS,
  clampZoom,
  nextZoomLevel,
  zoomViewportToPoint,
} from '@repo/engine/geometry';

describe('zoom domain', () => {
  describe('ZOOM_LEVELS', () => {
    it('reads as 1, 3, 6, 13, 25, 50, 100 … 25600 % (2% rung dropped)', () => {
      expect(ZOOM_LEVELS.map((z) => Math.round(z * 100))).toEqual([
        1, 3, 6, 13, 25, 50, 100, 200, 400, 800, 1600, 3200, 6400, 12800, 25600,
      ]);
    });

    it('spans exactly the zoom bounds', () => {
      expect(ZOOM_LEVELS[0]).toBe(MIN_ZOOM);
      expect(ZOOM_LEVELS[ZOOM_LEVELS.length - 1]).toBe(MAX_ZOOM);
    });
  });

  describe('clampZoom', () => {
    it('clamps below the floor and above the ceiling', () => {
      expect(clampZoom(0.001)).toBe(MIN_ZOOM);
      expect(clampZoom(1000)).toBe(MAX_ZOOM);
    });
    it('passes an in-range scale through', () => {
      expect(clampZoom(1.37)).toBe(1.37);
    });
  });

  describe('nextZoomLevel', () => {
    it('steps up / down from an on-ladder scale', () => {
      expect(nextZoomLevel(1, 1)).toBe(2);
      expect(nextZoomLevel(1, -1)).toBe(0.5);
    });

    it('steps to the neighbouring rung from an off-ladder scale', () => {
      expect(nextZoomLevel(1.37, 1)).toBe(2);
      expect(nextZoomLevel(1.37, -1)).toBe(1);
    });

    it('skips the dropped 2% rung at the floor (1 ↔ 3)', () => {
      expect(nextZoomLevel(MIN_ZOOM, 1)).toBe(0.03);
      expect(nextZoomLevel(0.03, -1)).toBe(MIN_ZOOM);
    });

    it('clamps at the ends', () => {
      expect(nextZoomLevel(MAX_ZOOM, 1)).toBe(MAX_ZOOM);
      expect(nextZoomLevel(MIN_ZOOM, -1)).toBe(MIN_ZOOM);
    });
  });

  describe('zoomViewportToPoint', () => {
    it('keeps the anchored screen point fixed', () => {
      const before = { x: 0, y: 0, scale: 1 };
      const sx = 100;
      const sy = 40;
      // world point currently under (sx, sy): w = (screen - v) / scale
      const worldX = (sx - before.x) / before.scale;
      const worldY = (sy - before.y) / before.scale;

      const after = zoomViewportToPoint(before, sx, sy, 2);
      expect(after.scale).toBe(2);
      // the same world point must still map to (sx, sy): screen = world*scale + v
      expect(worldX * after.scale + after.x).toBeCloseTo(sx);
      expect(worldY * after.scale + after.y).toBeCloseTo(sy);
    });

    it('keeps the anchored point fixed with a non-zero offset + off-ladder scale', () => {
      // Non-zero x/y so the `(screen - v)` offset term is actually exercised (a
      // zero viewport makes world == screen and hides offset bugs).
      const before = { x: 137, y: -84, scale: 1.37 };
      const sx = 220;
      const sy = 96;
      const worldX = (sx - before.x) / before.scale;
      const worldY = (sy - before.y) / before.scale;

      const after = zoomViewportToPoint(before, sx, sy, 3.2);
      expect(after.scale).toBe(3.2);
      expect(worldX * after.scale + after.x).toBeCloseTo(sx);
      expect(worldY * after.scale + after.y).toBeCloseTo(sy);
    });

    it('clamps the target scale', () => {
      expect(zoomViewportToPoint({ x: 0, y: 0, scale: 1 }, 0, 0, 9999).scale).toBe(MAX_ZOOM);
      expect(zoomViewportToPoint({ x: 0, y: 0, scale: 1 }, 0, 0, 0.0001).scale).toBe(MIN_ZOOM);
    });
  });
});
