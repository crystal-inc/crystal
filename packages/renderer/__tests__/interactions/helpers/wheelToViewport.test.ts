import { describe, expect, it } from 'vitest';
import { wheelToViewport } from '../../../src/interactions/helpers/wheelToViewport';
import {
  MAX_WHEEL_DELTA,
  PAN_SPEED,
  WHEEL_LINE_HEIGHT_PX,
  ZOOM_WHEEL_COEFF,
} from '../../../src/config';

describe('wheelToViewport', () => {
  const vp = { x: 10, y: 20, scale: 1 };

  it('pans in pixels and line units and routes horizontal motion to x', () => {
    expect(
      wheelToViewport(
        vp,
        { deltaX: 4, deltaY: 8, zoom: false, horizontal: false },
        { x: 0, y: 0 },
      ),
    ).toEqual({ x: 10 - 4 * PAN_SPEED, y: 20 - 8 * PAN_SPEED });
    expect(
      wheelToViewport(
        vp,
        { deltaX: 0, deltaY: 1, deltaMode: 1, zoom: false, horizontal: false },
        { x: 0, y: 0 },
      ).y,
    ).toBe(20 - WHEEL_LINE_HEIGHT_PX * PAN_SPEED);
    expect(
      wheelToViewport(
        vp,
        { deltaX: 0, deltaY: 6, zoom: false, horizontal: true },
        { x: 0, y: 0 },
      ),
    ).toEqual({ x: 10 - 6 * PAN_SPEED, y: 20 });
  });

  it('zooms about the pointer with a clamped exponential factor', () => {
    const next = wheelToViewport(
      vp,
      { deltaX: 0, deltaY: 10_000, zoom: true, horizontal: false },
      { x: 100, y: 50 },
    );
    const scale = Math.pow(2, -MAX_WHEEL_DELTA * ZOOM_WHEEL_COEFF);
    expect(next.scale).toBeCloseTo(scale, 12);
    expect(next.x).toBeCloseTo(100 + (vp.x - 100) * scale, 12);
    expect(next.y).toBeCloseTo(50 + (vp.y - 50) * scale, 12);
  });
});
