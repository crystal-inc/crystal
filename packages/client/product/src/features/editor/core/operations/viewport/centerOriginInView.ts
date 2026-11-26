import { DEFAULT_VIEWPORT } from '@repo/engine/geometry';
import { getCanvasVisibleRect } from '@/features/editor/core/stores/canvasViewportSize';
import type { CanvasViewStatePorts } from '../../engine/canvasStateBinding';

/**
 * Open a canvas with no remembered camera on the world origin: the origin sits
 * in the middle of the visible canvas, at the default zoom. A canvas measured
 * later is centred once it is, unless the camera has moved meanwhile.
 * Answers a release for the wait.
 */
export function centerOriginInView(
  ports: Pick<CanvasViewStatePorts, 'viewport' | 'viewportSize'>,
): () => void {
  const center = (): boolean => {
    const visible = getCanvasVisibleRect(ports.viewportSize);
    if (visible.width === 0 || visible.height === 0) return false;
    ports.viewport.getState().setViewport({
      x: visible.x + visible.width / 2,
      y: visible.y + visible.height / 2,
      scale: DEFAULT_VIEWPORT.scale,
    });
    return true;
  };
  ports.viewport.getState().resetViewport();
  if (center()) return () => {};
  const untouched = () => {
    const { x, y, scale } = ports.viewport.getState();
    return (
      x === DEFAULT_VIEWPORT.x &&
      y === DEFAULT_VIEWPORT.y &&
      scale === DEFAULT_VIEWPORT.scale
    );
  };
  let release: (() => void) | null = ports.viewportSize.subscribe(() => {
    if (!untouched()) return stop();
    if (center()) stop();
  });
  const stop = () => {
    release?.();
    release = null;
  };
  return stop;
}
