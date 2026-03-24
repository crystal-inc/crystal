import { useViewportStore } from '@/features/editor/shared/stores/viewport';
import { screenToWorld } from '@repo/engine/geometry';
import type { Point } from '@repo/engine/geometry';

export function getWorldPoint(clientX: number, clientY: number, canvasRect: DOMRect): Point {
  const { x, y, scale } = useViewportStore.getState();
  return screenToWorld(clientX - canvasRect.left, clientY - canvasRect.top, { x, y, scale });
}
