import { describe, expect, it } from 'vitest';
import { it as property } from '@fast-check/vitest';
import fc from 'fast-check';
import {
  CODE_PROJECT_TAB,
  createCodeModePresentation,
} from '@/features/editor/core/code-mode/codeModePresentation';
import {
  fitPipViewport,
  PIP_ANCHORS,
} from '@/features/editor/core/code-mode/codeModeGeometry';
import {
  clampPipRect,
  nearestPipAnchor,
  resolvePipRect,
} from '@/shared/picture-in-picture/pipGeometry';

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
        nearestPipAnchor(
          { ...expected, x: x + 4, y: y - 6 },
          bounds,
          PIP_ANCHORS,
        ),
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
    owner.move({ x: 20, y: 20 });
    expect(owner.getRect()).toMatchObject({ x: 20, y: 20 });
    owner.park();
    expect(owner.getRect()).toMatchObject({ x: 12, y: 12 });
    owner.setBounds({
      ...bounds,
      application: { x: 20, y: 30, width: 700, height: 500 },
    });
    expect(owner.getRect()).toMatchObject({ x: 32, y: 42 });
  });

  it('keeps a freely dropped PiP in place through layout and screen changes', () => {
    const owner = createCodeModePresentation();
    owner.setBounds(bounds);
    owner.setMode('code');
    owner.move({ x: 450, y: 200 });
    owner.park();
    const dropped = owner.getRect();
    expect(dropped).toMatchObject({ x: 450, y: 200 });
    owner.setBounds({
      ...bounds,
      preview: { x: 500, y: 80, width: 680, height: 700 },
    });
    owner.swapScreens();
    owner.setMode('design');
    owner.setMode('code');
    expect(owner.getRect()).toEqual(dropped);
    owner.setBounds({
      ...bounds,
      application: { x: 0, y: 0, width: 700, height: 400 },
    });
    expect(owner.getRect()).toMatchObject({ x: 388, y: 188 });
  });

  it.each([
    { offset: 16, expectedX: 412 },
    { offset: 17, expectedX: 412 },
    { offset: 32, expectedX: 412 },
    { offset: 33, expectedX: 445 },
  ])(
    'only snaps within 32px of a parking point (%j)',
    ({ offset, expectedX }) => {
      const owner = createCodeModePresentation();
      owner.setBounds(bounds);
      owner.move({ x: 412 + offset, y: 72 });
      owner.park();
      expect(owner.getRect()).toMatchObject({ x: expectedX, y: 72 });
    },
  );

  it('restores a tucked PiP against the new window and keeps Code preferred in a Space', () => {
    const owner = createCodeModePresentation();
    owner.setBounds(bounds);
    owner.setMode('code');
    owner.resize({ width: 240, height: 160 }, { x: 300, y: 170 });
    owner.park('right');

    let inSpace = true;
    const restored = createCodeModePresentation(
      undefined,
      () => !inSpace,
      owner.capture(),
    );
    restored.setBounds({
      ...bounds,
      application: { x: 30, y: 40, width: 800, height: 450 },
    });
    restored.refreshMode();
    expect(restored.getMode()).toBe('design');
    expect(restored.capture().mode).toBe('code');

    inSpace = false;
    restored.refreshMode();
    expect(restored.getMode()).toBe('code');
    expect(restored.getMainScreen()).toBe('canvas');
    expect(restored.getTucked()).toEqual({ edge: 'right', centerY: 290 });
    expect(restored.getRect()).toMatchObject({ width: 240, height: 160 });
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

it('swaps the Code screens without changing mode or the parked PiP rect', () => {
  const owner = createCodeModePresentation();
  const bounds = {
    application: { x: 0, y: 0, width: 1200, height: 800 },
    preview: { x: 400, y: 60, width: 780, height: 720 },
  };
  owner.setBounds(bounds);
  owner.swapScreens();
  expect(owner.getMainScreen()).toBe('canvas');
  owner.setMode('code');
  const pip = owner.getRect();
  expect(owner.getCanvasRect()).toBe(bounds.preview);
  owner.swapScreens();
  expect(owner.getMode()).toBe('code');
  expect(owner.getMainScreen()).toBe('app');
  expect(owner.getCanvasRect()).toBe(pip);
  expect(owner.getRect()).toBe(pip);
  owner.swapScreens();
  expect(owner.getMainScreen()).toBe('canvas');
  expect(owner.getCanvasRect()).toBe(bounds.preview);
});

it.each(['left', 'right'] as const)(
  'tucks the PiP completely past the %s edge and restores it after a resize',
  (edge) => {
    const owner = createCodeModePresentation();
    owner.setBounds(bounds);
    owner.setMode('code');
    owner.selectView(CODE_PROJECT_TAB);
    owner.move({ x: edge === 'left' ? 12 : 888, y: 170 });
    owner.park(edge);
    expect(owner.getTuckedEdge()).toBe(edge);
    expect(owner.getCanvasRect()).toMatchObject({
      x: edge === 'left' ? -300 : 1200,
      y: 170,
    });
    expect(owner.getMainScreen()).toBe('app');
    owner.setBounds({
      ...bounds,
      application: { x: 20, y: 30, width: 700, height: 500 },
    });
    expect(owner.getCanvasRect().x).toBe(edge === 'left' ? -280 : 720);
    owner.revealPip();
    expect(owner.getTuckedEdge()).toBeNull();
    expect(owner.getMainScreen()).toBe('app');
    expect(owner.getCanvasRect()).toMatchObject({
      x: edge === 'left' ? 32 : 408,
      y: 170,
    });
  },
);

it('tucks on release only after more than half the PiP has crossed the right edge', () => {
  const owner = createCodeModePresentation();
  owner.setBounds(bounds);
  owner.setMode('code');
  owner.selectView(CODE_PROJECT_TAB);
  owner.move({ x: 1050, y: 150 });
  expect(owner.getCanvasRect().x).toBe(1050);
  owner.park();
  expect(owner.getTuckedEdge()).toBeNull();
  expect(owner.getCanvasRect().x).toBe(888);

  owner.move({ x: 1051, y: 150 });
  expect(owner.getCanvasRect().x).toBe(1051);
  expect(owner.getTuckedEdge()).toBeNull();
  owner.park();
  expect(owner.getTuckedEdge()).toBe('right');
  expect(owner.getCanvasRect().x).toBe(1200);
});
