import { describe, it, expect } from 'vitest';
import {
  MIN_ZOOM,
  MAX_ZOOM,
  ZOOM_LEVELS,
  clampZoom,
  nextZoomLevel,
  screenToWorld,
  worldToScreen,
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
    it('converts concrete world and screen points before keeping the anchor through zoom', () => {
      const identity = { x: 0, y: 0, scale: 1 };
      expect(screenToWorld(100, 200, identity)).toEqual({ x: 100, y: 200 });
      expect(worldToScreen({ x: 100, y: 200 }, identity)).toEqual({
        x: 100,
        y: 200,
      });

      const panned = { x: 50, y: 100, scale: 2 };
      expect(screenToWorld(200, 300, panned)).toEqual({ x: 75, y: 100 });
      expect(worldToScreen({ x: 75, y: 100 }, panned)).toEqual({
        x: 200,
        y: 300,
      });

      const fractional = { x: -120, y: 40, scale: 0.5 };
      const world = { x: 12.5, y: -34 };
      expect(worldToScreen(world, fractional)).toEqual({ x: -113.75, y: 23 });
      expect(screenToWorld(-113.75, 23, fractional)).toEqual(world);

      for (const viewport of [identity, panned, fractional]) {
        for (const point of [
          { x: 0, y: 0 },
          { x: 12.5, y: -34 },
          { x: 300, y: 220 },
        ]) {
          const screen = worldToScreen(point, viewport);
          const back = screenToWorld(screen.x, screen.y, viewport);
          expect(back.x).toBeCloseTo(point.x, 10);
          expect(back.y).toBeCloseTo(point.y, 10);
        }
      }

      const zoomed = zoomViewportToPoint(fractional, -113.75, 23, 3.2);
      expect(zoomed.scale).toBe(3.2);
      const screen = worldToScreen(world, zoomed);
      expect(screen.x).toBeCloseTo(-113.75, 9);
      expect(screen.y).toBeCloseTo(23, 9);
    });

    it('clamps the target scale', () => {
      expect(
        zoomViewportToPoint({ x: 0, y: 0, scale: 1 }, 0, 0, 9999).scale,
      ).toBe(MAX_ZOOM);
      expect(
        zoomViewportToPoint({ x: 0, y: 0, scale: 1 }, 0, 0, 0.0001).scale,
      ).toBe(MIN_ZOOM);
    });
  });
});
