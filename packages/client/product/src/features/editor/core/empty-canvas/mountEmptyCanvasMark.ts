import type { LocalScene, OwnedLocalScene } from '@repo/engine/scene';
import type { CanvasSession } from '../workspace/canvasSession';
import { useAppThemeStore } from '@/shared/stores/theme';
import { EMPTY_CANVAS_MARK_ID, emptyCanvasMarkNode } from './emptyCanvasMark';

/** The mark's own LocalScene layer: nothing else writes to it, and it holds one ghost. */
const EMPTY_CANVAS_MARK_OWNER: unique symbol = Symbol('empty-canvas-mark');

/**
 * Draws the empty page's mark into this canvas's scene for as long as it is mounted, and keeps it
 * at its screen size and place while the camera, the canvas or the theme change. The mark is a
 * LocalScene ghost: the renderer draws it with the scene and every piece of chrome above it, and
 * it has no id in the document, so pointing, selection and the layers never see it. A renderer
 * that is replaced (a new engine, a context loss) gets the mark again. Returns the teardown.
 */
export function mountEmptyCanvasMark(
  session: CanvasSession,
  offsetY = 0,
): () => void {
  const { viewport, viewportSize } = session.binding.state;
  let scene: LocalScene | null = null;
  let owned: OwnedLocalScene | null = null;
  let offScene: (() => void) | undefined;

  const draw = () => {
    if (session.signal.aborted) return;
    const current = session.getLocalScene();
    if (current !== scene) {
      offScene?.();
      owned?.clear();
      owned = null;
      scene = current;
      offScene = scene?.subscribe((change) => {
        if (change.kind !== 'rebind') return;
        owned = null;
        draw();
      });
    }
    if (!scene) return;
    const size = viewportSize.getState();
    if (size.width <= 0 || size.visible.width <= 0) return;
    const camera = viewport.getState();
    const node = emptyCanvasMarkNode(
      {
        viewport: { x: camera.x, y: camera.y, scale: camera.scale },
        surfaceWidth: size.width,
        visible: size.visible,
        theme: useAppThemeStore.getState().theme,
      },
      offsetY,
    );
    if (owned) owned.remove(EMPTY_CANVAS_MARK_ID);
    else owned = scene.forOwner(EMPTY_CANVAS_MARK_OWNER);
    owned.addGhost(node, null);
  };

  const unsubscribers = [
    session.subscribeRenderer(draw),
    viewport.subscribe(draw),
    viewportSize.subscribe(draw),
    useAppThemeStore.subscribe((next, previous) => {
      if (next.theme !== previous.theme) draw();
    }),
  ];
  draw();
  return () => {
    for (const unsubscribe of unsubscribers) unsubscribe();
    offScene?.();
    owned?.clear();
    owned = null;
    scene = null;
  };
}
