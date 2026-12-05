import { describe, expect, it } from 'vitest';
import { DEFAULT_VIEWPORT } from '@repo/engine/geometry';
import { createViewportStore } from '@/features/editor/core/stores/viewport';
import { createCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { centerOriginInView } from '@/features/editor/core/operations/viewport/centerOriginInView';

function ports() {
  return {
    viewport: createViewportStore(),
    viewportSize: createCanvasViewportSizeStore(),
  };
}

describe('centerOriginInView', () => {
  it('puts the world origin in the middle of the visible canvas, at the default zoom', () => {
    const p = ports();
    p.viewportSize.getState().setSize(1200, 800);
    p.viewportSize
      .getState()
      .setVisible(
        { x: 300, y: 0, width: 600, height: 800 },
        { x: 0, y: 0, width: 1200, height: 800 },
      );
    centerOriginInView(p);
    expect(p.viewport.getState()).toMatchObject({
      x: 600,
      y: 400,
      scale: DEFAULT_VIEWPORT.scale,
    });
  });

  it('centres a canvas measured later, once', () => {
    const p = ports();
    const release = centerOriginInView(p);
    expect(p.viewport.getState()).toMatchObject(DEFAULT_VIEWPORT);
    p.viewportSize.getState().setSize(1000, 600);
    expect(p.viewport.getState()).toMatchObject({ x: 500, y: 300 });
    p.viewportSize.getState().setSize(2000, 1200);
    expect(p.viewport.getState()).toMatchObject({ x: 500, y: 300 });
    release();
  });

  it('leaves a camera the user moved before the canvas was measured', () => {
    const p = ports();
    centerOriginInView(p);
    p.viewport.getState().setViewport({ x: 40, y: 50, scale: 0.5 });
    p.viewportSize.getState().setSize(1000, 600);
    expect(p.viewport.getState()).toMatchObject({ x: 40, y: 50, scale: 0.5 });
  });
});
