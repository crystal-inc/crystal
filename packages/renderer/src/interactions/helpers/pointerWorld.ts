import { screenToWorld, type Point } from '@repo/engine/geometry';
import type { SharedEngineContext } from '../../core/EnginePlugin';

/** The world point under a pointer event on the canvas. */
export function pointerWorld(
  context: SharedEngineContext,
  event: PointerEvent,
  canvas: HTMLCanvasElement,
): Point {
  const rect = canvas.getBoundingClientRect();
  return screenToWorld(
    event.clientX - rect.left,
    event.clientY - rect.top,
    context.state.getViewport(),
  );
}
