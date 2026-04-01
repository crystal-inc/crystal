import { createImageNode } from '@repo/engine/nodes';
import { screenToWorld } from '@repo/engine/geometry';
import type { BaseNode } from '@repo/engine/nodes';

const DEFAULT_SIZE_PX = 400;

export function toWorldPoint(
  clientX: number,
  clientY: number,
  viewport: { x: number; y: number; scale: number },
  offsetX = 0,
  offsetY = 0,
) {
  return screenToWorld(clientX - offsetX, clientY - offsetY, viewport);
}

export function buildImageNode(
  src: string,
  naturalWidth: number,
  naturalHeight: number,
  worldX: number,
  worldY: number,
  scale: number,
): BaseNode {
  const maxSize = DEFAULT_SIZE_PX / scale;
  return createImageNode(src, naturalWidth, naturalHeight, worldX, worldY, maxSize);
}
