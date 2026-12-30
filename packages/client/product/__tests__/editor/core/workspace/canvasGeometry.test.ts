import { expect, it } from 'vitest';
import { createViewportStore } from '@/features/editor/core/stores/viewport';
import { createCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { createCanvasGeometryPublisher } from '@/features/editor/core/workspace/canvasGeometry';

function setup(preserveScreenPosition = true) {
  const viewport = createViewportStore();
  const viewportSize = createCanvasViewportSizeStore();
  viewport.getState().setViewport({ x: -130, y: 70, scale: 1.75 });
  const publish = createCanvasGeometryPublisher(
    { viewport, viewportSize },
    preserveScreenPosition,
  );
  const screenPoint = () => ({
    x:
      viewportSize.getState().originX +
      viewport.getState().x +
      250 * viewport.getState().scale,
    y:
      viewportSize.getState().originY +
      viewport.getState().y +
      90 * viewport.getState().scale,
  });
  publish({ x: 800, y: 42, width: 400, height: 758 });
  return { viewport, viewportSize, publish, screenPoint };
}

it('keeps a world point fixed while the divider moves in both directions', () => {
  const view = setup();
  const before = view.screenPoint();
  for (const x of [700, 900, 650, 950, 800]) {
    view.publish({ x, y: 42, width: 1200 - x, height: 758 });
    expect(view.screenPoint()).toEqual(before);
    expect(view.viewport.getState().scale).toBe(1.75);
  }
});

it('keeps the same screen point when tokens change the work area and after a user pan', () => {
  const view = setup();
  const before = view.screenPoint();
  view.publish({ x: 920, y: 42, width: 280, height: 758 });
  expect(view.screenPoint()).toEqual(before);
  const camera = view.viewport.getState();
  camera.setViewport({ x: camera.x + 45, y: camera.y - 20 });
  const panned = view.screenPoint();
  view.publish({ x: 800, y: 42, width: 400, height: 758 });
  expect(view.screenPoint()).toEqual(panned);
});

it('preserves Main camera and establishes a fresh Side origin without an initial pan', () => {
  const main = setup(false);
  main.publish({ x: 0, y: 0, width: 800, height: 800 });
  expect(main.viewport.getState()).toMatchObject({
    x: -130,
    y: 70,
    scale: 1.75,
  });
  const side = setup();
  expect(side.viewport.getState()).toMatchObject({
    x: -130,
    y: 70,
    scale: 1.75,
  });
});

it('does not drift across fast fractional resizes or duplicate geometry publications', () => {
  const view = setup();
  const before = view.screenPoint();
  for (let index = 0; index < 500; index++) {
    const rect = {
      x: 610 + (index % 31) * 7.125,
      y: 42.25,
      width: 400,
      height: 757.75,
    };
    view.publish(rect);
    view.publish(rect);
    // The camera rests on whole pixels, so half a pixel off and never more.
    expect(Math.abs(view.screenPoint().x - before.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(view.screenPoint().y - before.y)).toBeLessThanOrEqual(0.5);
  }
});

it('keeps the same screen point after the retained view remounts at a changed origin', () => {
  const view = setup();
  const before = view.screenPoint();
  const remounted = createCanvasGeometryPublisher(view, true);
  remounted({ x: 920, y: 42, width: 280, height: 758 });
  expect(view.screenPoint()).toEqual(before);
});
