import { useViewportStore } from '@/features/editor/shared/stores/viewport';
import { createImageNode } from '@repo/engine/nodes';
import { screenToWorld } from '@repo/engine/geometry';
import type { BaseNode } from '@repo/engine/nodes';

const DEFAULT_SIZE_PX = 400;

export function toWorldPoint(clientX: number, clientY: number, offsetX = 0, offsetY = 0) {
  const { x: vpX, y: vpY, scale } = useViewportStore.getState();
  return screenToWorld(clientX - offsetX, clientY - offsetY, { x: vpX, y: vpY, scale });
}

export function buildImageNode(
  src: string,
  naturalWidth: number,
  naturalHeight: number,
  worldX: number,
  worldY: number,
): BaseNode {
  const { scale } = useViewportStore.getState();
  const maxSize = DEFAULT_SIZE_PX / scale;
  return createImageNode(src, naturalWidth, naturalHeight, worldX, worldY, maxSize);
}
