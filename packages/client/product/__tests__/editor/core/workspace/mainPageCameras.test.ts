import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { createActivePageStore } from '@/features/editor/core/stores/activePage';
import { createViewportStore } from '@/features/editor/core/stores/viewport';
import { createCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { followPageCameras } from '@/features/editor/core/workspace/mainPageCameras';

const near = createNode('frame', {
  transform: { x: 0, y: 0, width: 100, height: 100 },
});

/** Two pages: `a` empty, `b` holding one frame far from the origin and one at it. */
function setup(
  saved?: Parameters<typeof followPageCameras>[2],
  focus?: readonly string[],
) {
  const graphs = {
    a: createStandaloneSceneGraph(),
    b: createStandaloneSceneGraph(),
  };
  graphs.b.addNode(
    createNode('frame', {
      transform: { x: 5000, y: 5000, width: 400, height: 200 },
    }),
  );
  graphs.b.addNode(near);
  const document = {
    getPage: (id: string) =>
      id in graphs
        ? { id, sceneGraph: graphs[id as keyof typeof graphs] }
        : undefined,
    getUserPages: () => [{ id: 'a' }, { id: 'b' }],
  } as unknown as Pick<WorkspaceDoc, 'getPage' | 'getUserPages'>;
  const ports = {
    page: createActivePageStore(),
    viewport: createViewportStore(),
    viewportSize: createCanvasViewportSizeStore(),
  };
  ports.viewportSize.getState().setSize(1000, 800);
  const visible = { x: 0, y: 0, width: 1000, height: 800 };
  ports.viewportSize.getState().setVisible(visible, visible);
  ports.page.getState().setActivePageId('a');
  const cameras = followPageCameras(document, ports, saved, focus);
  const camera = () => {
    const { x, y, scale } = ports.viewport.getState();
    return { x, y, scale };
  };
  const go = (pageId: string) => ports.page.getState().setActivePageId(pageId);
  return { ports, cameras, camera, go };
}

describe('followPageCameras', () => {
  it('opens a page never shown on its content, and returns to where each page was left', () => {
    const { ports, cameras, camera, go } = setup();
    ports.viewport.getState().setViewport({ x: 11, y: 22, scale: 2 });
    go('b');
    // Framed on both frames: their union's centre lands in the middle of the canvas.
    const onB = camera();
    expect(onB.x + 2700 * onB.scale).toBeCloseTo(500);
    expect(onB.y + 2600 * onB.scale).toBeCloseTo(400);
    ports.viewport.getState().setViewport({ x: 7, y: 8, scale: 0.5 });
    go('a');
    expect(camera()).toEqual({ x: 11, y: 22, scale: 2 });
    go('b');
    expect(camera()).toEqual({ x: 7, y: 8, scale: 0.5 });
    cameras.release();
  });

  it('captures the other pages’ cameras and restores them from a saved record', () => {
    const first = setup();
    first.go('b');
    first.ports.viewport.getState().setViewport({ x: 1, y: 2, scale: 3 });
    first.go('a');
    const saved = first.cameras.capture();
    expect(saved).toEqual({ b: { x: 1, y: 2, scale: 3 } });
    first.cameras.release();

    const second = setup(saved);
    second.go('b');
    expect(second.camera()).toEqual({ x: 1, y: 2, scale: 3 });
    second.cameras.release();
  });

  it('keeps no camera for a page left before the canvas was measured', () => {
    const { ports, cameras, camera, go } = setup();
    const unmeasured = { x: 0, y: 0, width: 0, height: 0 };
    ports.viewportSize.getState().setSize(0, 0);
    ports.viewportSize.getState().setVisible(unmeasured, unmeasured);
    go('b');
    go('a');
    expect(cameras.capture()).toEqual({});
    const visible = { x: 0, y: 0, width: 1000, height: 800 };
    ports.viewportSize.getState().setSize(1000, 800);
    ports.viewportSize.getState().setVisible(visible, visible);
    go('b');
    // Still framed on its content rather than a camera from before measurement.
    expect(camera().x + 2700 * camera().scale).toBeCloseTo(500);
    cameras.release();
  });

  it('opens a page framed on a focused node, at no more than its real size', () => {
    const { cameras, camera, go } = setup(undefined, [near.id, 'elsewhere']);
    go('b');
    expect(camera()).toEqual({ x: 450, y: 350, scale: 1 });
    cameras.release();
  });
});
