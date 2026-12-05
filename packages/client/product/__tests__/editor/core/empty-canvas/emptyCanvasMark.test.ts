import { describe, expect, it } from 'vitest';
import { createStore } from 'zustand/vanilla';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  EMPTY_CANVAS_MARK_ID,
} from '@/features/editor/core/empty-canvas/emptyCanvasMark';
import { mountEmptyCanvasMark } from '@/features/editor/core/empty-canvas/mountEmptyCanvasMark';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { useAppThemeStore } from '@/shared/stores/theme';

describe('mountEmptyCanvasMark', () => {
  function fakeSession() {
    const scene = new LocalScene(createStandaloneSceneGraph());
    const viewport = createStore(() => ({ x: 0, y: 0, scale: 1 }));
    const viewportSize = createStore(() => ({
      width: 1600,
      visible: { x: 0, y: 0, width: 1600, height: 900 },
    }));
    const controller = new AbortController();
    const session = {
      signal: controller.signal,
      binding: { state: { viewport, viewportSize } },
      getLocalScene: () => scene,
      subscribeRenderer: () => () => {},
    } as unknown as CanvasSession;
    return { scene, viewport, session };
  }

  it('draws one ghost, follows the camera and the theme, and leaves nothing behind', () => {
    useAppThemeStore.getState().setTheme('light');
    const { scene, viewport, session } = fakeSession();
    const unmount = mountEmptyCanvasMark(session);
    expect([...scene.ghostIds()]).toEqual([EMPTY_CANVAS_MARK_ID]);
    const before = scene.getNode(EMPTY_CANVAS_MARK_ID)!.components.transform.width;

    viewport.setState({ scale: 2 });
    expect(scene.getNode(EMPTY_CANVAS_MARK_ID)!.components.transform.width).toBeCloseTo(
      before / 2,
      6,
    );

    useAppThemeStore.getState().setTheme('dark');
    expect(
      scene.getNode(EMPTY_CANVAS_MARK_ID)!.components.fills?.fills[0]?.paint,
    ).toMatchObject({ color: { r: 65 / 255 } });

    scene.rebind(createStandaloneSceneGraph());
    expect([...scene.ghostIds()]).toEqual([EMPTY_CANVAS_MARK_ID]);

    unmount();
    expect([...scene.ghostIds()]).toEqual([]);
    expect(scene.isEmpty()).toBe(true);
  });

  it('restores the mark when the same local scene is rebound', () => {
    const { scene, session } = fakeSession();
    const unmount = mountEmptyCanvasMark(session);
    try {
      scene.rebind(createStandaloneSceneGraph());
      expect([...scene.ghostIds()]).toEqual([EMPTY_CANVAS_MARK_ID]);
    } finally {
      unmount();
    }
    scene.rebind(createStandaloneSceneGraph());
    expect([...scene.ghostIds()]).toEqual([]);
  });
});
