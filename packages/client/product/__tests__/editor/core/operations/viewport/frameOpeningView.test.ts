import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createViewportStore } from '@/features/editor/core/stores/viewport';
import { createCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { frameOpeningView } from '@/features/editor/core/operations/viewport/frameOpeningView';

function ports() {
  return {
    viewport: createViewportStore(),
    viewportSize: createCanvasViewportSizeStore(),
  };
}

function measure(p: ReturnType<typeof ports>) {
  p.viewportSize.getState().setSize(1200, 800);
  p.viewportSize
    .getState()
    .setVisible(
      { x: 300, y: 0, width: 600, height: 800 },
      { x: 0, y: 0, width: 1200, height: 800 },
    );
}

function pageWith(
  ...boxes: { x: number; y: number; width: number; height: number }[]
) {
  const graph = createStandaloneSceneGraph();
  for (const transform of boxes)
    graph.addNode(createNode('frame', { transform }));
  return graph;
}

/** Where a world point lands on screen through the current camera. */
function onScreen(p: ReturnType<typeof ports>, x: number, y: number) {
  const { x: tx, y: ty, scale } = p.viewport.getState();
  return { x: tx + x * scale, y: ty + y * scale };
}

describe('frameOpeningView', () => {
  it('opens an empty page with its origin in the middle of the visible canvas, at 100%', () => {
    const p = ports();
    measure(p);
    frameOpeningView(p, () => createStandaloneSceneGraph());
    expect(p.viewport.getState()).toMatchObject({ x: 600, y: 400, scale: 1 });
  });

  it('opens on content far from the origin, centred in the visible canvas', () => {
    const p = ports();
    measure(p);
    frameOpeningView(p, () =>
      pageWith({ x: 5000, y: 3000, width: 2000, height: 1000 }),
    );
    expect(p.viewport.getState().scale).toBeLessThan(1);
    expect(onScreen(p, 6000, 3500).x).toBeCloseTo(600);
    expect(onScreen(p, 6000, 3500).y).toBeCloseTo(400);
    // The whole content is visible.
    expect(onScreen(p, 5000, 3000).x).toBeGreaterThanOrEqual(300);
    expect(onScreen(p, 7000, 4000).x).toBeLessThanOrEqual(900);
  });

  it('never magnifies small content past 100%', () => {
    const p = ports();
    measure(p);
    frameOpeningView(p, () => pageWith({ x: 0, y: 0, width: 40, height: 20 }));
    expect(p.viewport.getState().scale).toBe(1);
    expect(onScreen(p, 20, 10)).toEqual({ x: 600, y: 400 });
  });

  it('frames a canvas measured later, once', () => {
    const p = ports();
    const release = frameOpeningView(p, () => createStandaloneSceneGraph());
    p.viewportSize.getState().setSize(1000, 600);
    expect(p.viewport.getState()).toMatchObject({ x: 500, y: 300, scale: 1 });
    p.viewportSize.getState().setSize(2000, 1200);
    expect(p.viewport.getState()).toMatchObject({ x: 500, y: 300 });
    release();
  });

  it('keeps a camera moved before the canvas was measured', () => {
    const p = ports();
    frameOpeningView(p, () => createStandaloneSceneGraph());
    p.viewport.getState().setViewport({ x: 40, y: 50, scale: 0.5 });
    p.viewportSize.getState().setSize(1000, 600);
    expect(p.viewport.getState()).toMatchObject({ x: 40, y: 50, scale: 0.5 });
  });
});
