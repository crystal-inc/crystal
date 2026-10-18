import { describe, expect, it } from 'vitest';
import { wheelToViewport } from '@repo/renderer';
import { PAN_SPEED, WHEEL_LINE_HEIGHT_PX } from '@repo/renderer/config';
import {
  routeTwinWheel,
  type TwinWheelInput,
} from '@/features/focus-mode/core/routeTwinWheel';

// A twin at canvas (100, 50) drawn at 2×.
const vp = { x: 0, y: 0, scale: 2 };
const toCanvas = (x: number, y: number) => ({ x: 100 + x * 2, y: 50 + y * 2 });
const wheel = (o: Partial<TwinWheelInput>): TwinWheelInput => ({
  kind: 'wheel',
  deltaX: 0,
  deltaY: 0,
  deltaMode: 0,
  clientX: 10,
  clientY: 20,
  ctrlKey: false,
  metaKey: false,
  canScrollX: false,
  canScrollY: false,
  ...o,
});

describe('routeTwinWheel', () => {
  it('pans nothing while the page scrolls on both axes', () => {
    expect(
      routeTwinWheel(
        wheel({ deltaX: 3, deltaY: 40, canScrollX: true, canScrollY: true }),
        vp,
        toCanvas,
      ),
    ).toBeNull();
  });

  it('pans only the axis the page cannot scroll', () => {
    expect(
      routeTwinWheel(wheel({ deltaX: 3, deltaY: 40, canScrollY: true }), vp, toCanvas),
    ).toEqual({ x: -3 * PAN_SPEED, y: 0 });
  });

  it('pans both axes at the page end', () => {
    expect(routeTwinWheel(wheel({ deltaY: 40 }), vp, toCanvas)).toEqual({
      x: 0,
      y: -40 * PAN_SPEED,
    });
  });

  it('passes deltaMode through, so a line-mode wheel pans by lines', () => {
    expect(
      routeTwinWheel(wheel({ deltaY: 1, deltaMode: 1 }), vp, toCanvas),
    ).toEqual({ x: 0, y: -WHEEL_LINE_HEIGHT_PX * PAN_SPEED });
  });

  it.each([
    [true, false],
    [false, true],
  ])('ctrl=%s meta=%s always zooms the canvas under the pointer', (ctrlKey, metaKey) => {
    const input = wheel({
      deltaY: -20,
      ctrlKey,
      metaKey,
      canScrollX: true,
      canScrollY: true,
    });
    // anchored under the pointer: twin (10,20) → canvas (120,90)
    expect(routeTwinWheel(input, vp, toCanvas)).toEqual(
      wheelToViewport(
        vp,
        { deltaX: 0, deltaY: -20, deltaMode: 0, zoom: true, horizontal: false },
        { x: 120, y: 90 },
      ),
    );
  });
});
