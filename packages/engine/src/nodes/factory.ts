import type { BaseNode, NodeComponents, NodeType, TransformComponent } from './types';
import {
  getNodeDefaults,
  DEFAULT_TRANSFORM,
  DEFAULT_APPEARANCE,
  DEFAULT_NODE_NAMES,
} from './defaults';
import { roundTransform } from './roundTransform';
import { generateId } from '@repo/shared';

export function createNode(
  type: NodeType,
  transform?: Partial<TransformComponent>,
  overrides?: Partial<NodeComponents>,
): BaseNode {
  return {
    id: generateId(),
    type,
    name: DEFAULT_NODE_NAMES[type],
    parentId: null,
    components: {
      transform: roundTransform({ ...DEFAULT_TRANSFORM, ...transform }),
      appearance: { ...DEFAULT_APPEARANCE },
      ...getNodeDefaults(type),
      ...overrides,
    },
  };
}

export function createImageNode(
  src: string,
  naturalWidth: number,
  naturalHeight: number,
  worldX: number,
  worldY: number,
  maxSize: number,
): BaseNode {
  const ratio = naturalWidth / naturalHeight;
  const width = ratio >= 1 ? maxSize : maxSize * ratio;
  const height = ratio >= 1 ? maxSize / ratio : maxSize;

  return createNode(
    'image',
    {
      x: worldX - width / 2,
      y: worldY - height / 2,
      width,
      height,
    },
    {
      image: { src, fit: 'fill' },
    },
  );
}
