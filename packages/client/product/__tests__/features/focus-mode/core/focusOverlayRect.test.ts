import { describe, expect, it } from 'vitest';
import { focusDevice } from '@/features/focus-mode/core/focusDevices';
import {
  focusOverlayRect,
  twinPointToCanvas,
} from '@/features/focus-mode/core/focusOverlayRect';

describe('focusOverlayRect', () => {
  it('overrides only preview width while keeping the device height and frame anchor', () => {
    expect(
      focusOverlayRect({
        frameWorld: { x: 100, y: 40, rotation: 30 },
        frameSize: { width: 1440, height: 900 },
        device: focusDevice('iphone-15-pro'),
        customWidth: 800,
        viewport: { x: -20, y: 30, scale: 0.5 },
        origin: { x: 0, y: 0 },
      }),
    ).toEqual({
      left: 30,
      top: 50,
      width: 800,
      height: 852,
      scale: 0.5,
      rotation: 30,
    });
  });

  it.each([0.25, 1, 3.5])(
    'keeps a device box anchored at the frame world top-left at scale %s',
    (scale) => {
      const rect = focusOverlayRect({
        frameWorld: { x: 100, y: 40, rotation: 0 },
        frameSize: { width: 1440, height: 900 },
        device: focusDevice('iphone-15-pro'),
        viewport: { x: -20, y: 30, scale },
        origin: { x: 0, y: 0 },
      });
      expect(rect).toEqual({
        left: 100 * scale - 20,
        top: 40 * scale + 30,
        width: 393,
        height: 852,
        scale,
        rotation: 0,
      });
    },
  );

  it('full frame uses the frame size and subtracts the session origin', () => {
    expect(
      focusOverlayRect({
        frameWorld: { x: 0, y: 0, rotation: 15 },
        frameSize: { width: 800, height: 600 },
        device: focusDevice('full'),
        viewport: { x: 10, y: 10, scale: 2 },
        origin: { x: 4, y: 6 },
      }),
    ).toEqual({
      left: 6,
      top: 4,
      width: 800,
      height: 600,
      scale: 2,
      rotation: 15,
    });
  });
});

describe('twinPointToCanvas', () => {
  it('maps a twin point to canvas px through scale and rotation', () => {
    const rect = {
      left: 96,
      top: 44,
      width: 393,
      height: 852,
      scale: 2,
      rotation: 0,
    };
    expect(twinPointToCanvas(rect, { x: 4, y: 6 }, 10, 20)).toEqual({
      x: 120,
      y: 90,
    });
    const turned = twinPointToCanvas(
      { ...rect, rotation: 90 },
      { x: 4, y: 6 },
      10,
      0,
    );
    expect(turned.x).toBeCloseTo(100);
    expect(turned.y).toBeCloseTo(70);
  });

  it('inverts the rect: the twin origin lands on the frame corner in canvas px', () => {
    const origin = { x: -30, y: -12 };
    const rect = focusOverlayRect({
      frameWorld: { x: 50, y: 25, rotation: 30 },
      frameSize: { width: 200, height: 100 },
      device: focusDevice('full'),
      viewport: { x: 7, y: 9, scale: 1.5 },
      origin,
    });
    expect(twinPointToCanvas(rect, origin, 0, 0)).toEqual({
      x: 50 * 1.5 + 7,
      y: 25 * 1.5 + 9,
    });
  });
});
