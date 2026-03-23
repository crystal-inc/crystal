import { nanoid } from 'nanoid';
import { useViewportStore } from '@/store/viewport';
import { DEFAULT_IMAGE_STYLES, DEFAULT_IMAGE_PROPERTIES } from '@/constants/elementDefaults';
import type { ImageNode } from '@/types/nodes/node';
const DEFAULT_SIZE_PX = 400;

export function toWorldPoint(clientX: number, clientY: number, offsetX = 0, offsetY = 0) {
  const { x: vpX, y: vpY, scale } = useViewportStore.getState();
  return {
    x: (clientX - offsetX - vpX) / scale,
    y: (clientY - offsetY - vpY) / scale,
  };
}

export function buildImageNode(
  src: string,
  naturalWidth: number,
  naturalHeight: number,
  worldX: number,
  worldY: number,
): ImageNode {
  const { scale } = useViewportStore.getState();
  const maxSize = DEFAULT_SIZE_PX / scale;
  const ratio = naturalWidth / naturalHeight;
  const width = ratio >= 1 ? maxSize : maxSize * ratio;
  const height = ratio >= 1 ? maxSize / ratio : maxSize;

  return {
    id: nanoid(),
    type: 'image',
    name: 'image',
    parentId: null,
    childrenIds: [],
    x: worldX - width / 2,
    y: worldY - height / 2,
    width,
    height,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    styles: structuredClone(DEFAULT_IMAGE_STYLES),
    properties: { ...DEFAULT_IMAGE_PROPERTIES, src },
  };
}
