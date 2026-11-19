import { describe, expect, it } from 'vitest';
import { createStore } from 'zustand/vanilla';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  EMPTY_CANVAS_MARK_ID,
  emptyCanvasMarkNode,
  type EmptyCanvasMarkView,
} from '@/features/editor/core/empty-canvas/emptyCanvasMark';
import { mountEmptyCanvasMark } from '@/features/editor/core/empty-canvas/mountEmptyCanvasMark';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { useAppThemeStore } from '@/shared/stores/theme';

const view = (scale: number, theme: 'light' | 'dark' = 'light'): EmptyCanvasMarkView => ({
  viewport: { x: 120, y: -40, scale },
  surfaceWidth: 1600,
  visible: { x: 240, y: 48, width: 1200, height: 800 },
  theme,
});

/** Where a world point lands on the canvas surface, in px. */
const toScreen = (v: EmptyCanvasMarkView, x: number, y: number) => ({
  x: x * v.viewport.scale + v.viewport.x,
  y: y * v.viewport.scale + v.viewport.y,
});

describe('emptyCanvasMarkNode', () => {
  it('keeps the mark the same size and place on screen at any zoom', () => {
    const boxes = [0.25, 1, 3].map((scale) => {
      const v = view(scale);
      const { x, y, width, height } = emptyCanvasMarkNode(v).components.transform;
      const from = toScreen(v, x, y);
      const to = toScreen(v, x + width, y + height);
      return { left: from.x, top: from.y, width: to.x - from.x, height: to.y - from.y };
    });
    for (const box of boxes) {
      expect(box.width).toBeCloseTo(boxes[0]!.width, 6);
      expect(box.left).toBeCloseTo(boxes[0]!.left, 6);
      expect(box.top).toBeCloseTo(boxes[0]!.top, 6);
    }
    // The SVG box is 250 px wide at this window width; the mark fills 388 of its 452 units.
    expect(boxes[0]!.width).toBeCloseTo((250 * 387.648) / 452, 1);
  });

  it('centres the SVG box in the visible canvas', () => {
    const v = view(2);
    const { x, y } = emptyCanvasMarkNode(v).components.transform;
    const unit = 250 / 452 / v.viewport.scale;
    const center = toScreen(v, x + 194 * unit, y + 193 * unit);
    expect(center.x).toBeCloseTo(240 + 600, 6);
    expect(center.y).toBeCloseTo(48 + 400, 6);
  });

  it('embosses the mark for the theme, with shadows of a constant screen size', () => {
    const light = emptyCanvasMarkNode(view(1, 'light'));
    const dark = emptyCanvasMarkNode(view(4, 'dark'));
    expect(light.components.fills?.fills[0]?.paint).toMatchObject({
      type: 'solid',
      color: { r: 242 / 255, g: 243 / 255, b: 245 / 255 },
    });
    expect(dark.components.fills?.fills[0]?.paint).toMatchObject({
      color: { r: 65 / 255, g: 65 / 255, b: 65 / 255 },
    });
    expect(light.components.effects?.effects).toHaveLength(2);
    expect(dark.components.effects?.effects[0]).toMatchObject({
      type: 'dropShadow',
      offset: { x: 0.25, y: 0.5 },
      radius: 0.5,
    });
    expect(light.components.strokes?.strokes).toEqual([]);
  });
});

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
