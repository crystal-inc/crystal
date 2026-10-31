import { describe, expect, it } from 'vitest';
import { it as property } from '@fast-check/vitest';
import fc from 'fast-check';
import { createCodeModePresentation } from '@/features/editor/core/code-mode/codeModePresentation';
import {
  clampPipRect,
  fitPipViewport,
  PIP_ANCHORS,
  nearestPipAnchor,
  resolvePipRect,
} from '@/features/editor/core/code-mode/codeModeGeometry';

const bounds = {
  application: { x: 0, y: 0, width: 1200, height: 800 },
  preview: { x: 400, y: 60, width: 780, height: 720 },
};

describe('code mode presentation', () => {
  it('offers eight corners plus three vertical edge centres', () => {
    expect(PIP_ANCHORS).toHaveLength(11);
    expect(
      resolvePipRect('preview:top-left', bounds, { width: 300, height: 200 }),
    ).toEqual({ x: 412, y: 72, width: 300, height: 200 });
    expect(
      resolvePipRect('application:bottom-right', bounds, {
        width: 300,
        height: 200,
      }),
    ).toEqual({ x: 888, y: 588, width: 300, height: 200 });
  });

  it.each([
    ['preview:middle-left', 412, 320, 532, 400],
    ['preview:middle-right', 868, 320, 1048, 400],
    ['application:middle-left', 12, 300, 32, 430],
  ] as const)(
    'parks at %s and stays centred when its bounds change',
    (anchor, x, y, nextX, nextY) => {
      const expected = { x, y, width: 300, height: 200 };
      expect(PIP_ANCHORS).toContain(anchor);
      expect(resolvePipRect(anchor, bounds, expected)).toEqual(expected);
      expect(
        nearestPipAnchor({ ...expected, x: x + 4, y: y - 6 }, bounds),
      ).toBe(anchor);
      const owner = createCodeModePresentation();
      owner.setBounds(bounds);
      owner.setMode('code');
      owner.move({ x: x + 4, y: y - 6 });
      expect(owner.getRect()).toMatchObject({ x: x + 4, y: y - 6 });
      owner.park();
      expect(owner.getRect()).toEqual(expected);
      owner.setBounds({
        application: { x: 20, y: 30, width: 1400, height: 1000 },
        preview: { x: 520, y: 80, width: 840, height: 840 },
      });
      expect(owner.getRect()).toEqual({
        x: nextX,
        y: nextY,
        width: 300,
        height: 200,
      });
    },
  );

  it('parks only after release and follows the same corner after resizing', () => {
    const owner = createCodeModePresentation();
    owner.setBounds(bounds);
    owner.setMode('code');
    owner.move({ x: 30, y: 35 });
    expect(owner.getRect()).toMatchObject({ x: 30, y: 35 });
    owner.park();
    expect(owner.getRect()).toMatchObject({ x: 12, y: 12 });
    owner.setBounds({
      ...bounds,
      application: { x: 20, y: 30, width: 700, height: 500 },
    });
    expect(owner.getRect()).toMatchObject({ x: 32, y: 42 });
  });

  it('keeps oversized PiP inside a small window without losing its aspect ratio', () => {
    const rect = resolvePipRect(
      'application:bottom-right',
      {
        application: { x: 0, y: 0, width: 200, height: 140 },
        preview: { x: 100, y: 40, width: 90, height: 90 },
      },
      { width: 480, height: 320 },
    );
    expect(rect.x).toBeGreaterThanOrEqual(12);
    expect(rect.y).toBeGreaterThanOrEqual(12);
    expect(rect.x + rect.width).toBeLessThanOrEqual(188);
    expect(rect.y + rect.height).toBeLessThanOrEqual(128);
    expect(rect.width / rect.height).toBeCloseTo(1.5);
  });

  it('fits the same design view into the smaller viewport without moving document content', () => {
    expect(
      fitPipViewport(
        { x: 100, y: 50, scale: 2 },
        { x: 100, y: 50, width: 900, height: 600 },
        { width: 300, height: 200 },
      ),
    ).toEqual({ x: 0, y: 0, scale: 2 / 3 });
  });
});

property.prop({
  app: fc.record({
    x: fc.integer({ min: -1000, max: 1000 }),
    y: fc.integer({ min: -1000, max: 1000 }),
    width: fc.integer({ min: 0, max: 3000 }),
    height: fc.integer({ min: 0, max: 2000 }),
  }),
  pip: fc.record({
    x: fc.integer({ min: -3000, max: 5000 }),
    y: fc.integer({ min: -3000, max: 5000 }),
    width: fc.integer({ min: 0, max: 4000 }),
    height: fc.integer({ min: 0, max: 3000 }),
  }),
})(
  'keeps any PiP within the window with a stable aspect ratio and idempotent clamping',
  ({ app, pip }) => {
    const fitted = clampPipRect(pip, app);
    expect(fitted.x).toBeGreaterThanOrEqual(app.x);
    expect(fitted.y).toBeGreaterThanOrEqual(app.y);
    expect(fitted.x + fitted.width).toBeLessThanOrEqual(
      app.x + app.width + 1e-8,
    );
    expect(fitted.y + fitted.height).toBeLessThanOrEqual(
      app.y + app.height + 1e-8,
    );
    expect(fitted.width).toBeCloseTo(fitted.height * 1.5);
    expect(clampPipRect(fitted, app)).toEqual(fitted);
  },
);
