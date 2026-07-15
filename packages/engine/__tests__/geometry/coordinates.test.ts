import { describe, it, expect } from 'vitest';
import type { ViewportState } from '../../src/geometry/types';
import { screenToWorld, worldToScreen } from '../../src/geometry/coordinates';

describe('screenToWorld', () => {
  it('converts screen to world coords with default viewport', () => {
    const result = screenToWorld(100, 200, { x: 0, y: 0, scale: 1 });
    expect(result).toEqual({ x: 100, y: 200 });
  });

  it('accounts for viewport offset and scale', () => {
    const result = screenToWorld(200, 300, { x: 50, y: 100, scale: 2 });
    expect(result).toEqual({ x: 75, y: 100 });
  });
});

describe('worldToScreen', () => {
  it('converts world to screen coords with the identity viewport', () => {
    expect(worldToScreen({ x: 100, y: 200 }, { x: 0, y: 0, scale: 1 })).toEqual({
      x: 100,
      y: 200,
    });
  });

  it('applies the viewport scale then translation', () => {
    expect(worldToScreen({ x: 75, y: 100 }, { x: 50, y: 100, scale: 2 })).toEqual({
      x: 200,
      y: 300,
    });
  });

  it('round-trips with screenToWorld across pan and zoom', () => {
    const viewports: ViewportState[] = [
      { x: 0, y: 0, scale: 1 },
      { x: 50, y: 100, scale: 2 },
      { x: -120, y: 40, scale: 0.5 },
    ];
    for (const viewport of viewports) {
      for (const world of [{ x: 0, y: 0 }, { x: 12.5, y: -34 }, { x: 300, y: 220 }]) {
        const screen = worldToScreen(world, viewport);
        const back = screenToWorld(screen.x, screen.y, viewport);
        expect(back.x).toBeCloseTo(world.x, 10);
        expect(back.y).toBeCloseTo(world.y, 10);
      }
    }
  });
});
