import type Konva from 'konva';
import { useViewportStore } from '@/store/viewport';
import type { Point } from '@/types/geometry';

export function getCanvasPoint(stage: Konva.Stage | null): Point | null {
  if (!stage) return null;
  const { x, y, scale } = useViewportStore.getState();
  const pointer = stage.getPointerPosition();
  if (!pointer) return null;
  return {
    x: (pointer.x - x) / scale,
    y: (pointer.y - y) / scale,
  };
}
