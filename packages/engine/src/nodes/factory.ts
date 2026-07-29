import type {
  AppearanceComponent,
  BaseNode,
  NodeComponents,
  NodeType,
  TransformComponent,
} from './types';
import {
  getNodeDefaults,
  DEFAULT_TRANSFORM,
  DEFAULT_APPEARANCE,
  DEFAULT_NODE_NAMES,
} from './defaults';
import { normalizeTransformForWrite } from './normalizeTransformForWrite';
import { generateId } from '@repo/shared';
import type { TextCreationDefaults } from './text/textCreationDefaults';

export type CreateNodeInit = Partial<Omit<NodeComponents, 'transform' | 'appearance'>> & {
  transform?: Partial<TransformComponent>;
  appearance?: Partial<AppearanceComponent>;
};

export interface CreateNodeOptions {
  textCreationDefaults?: TextCreationDefaults;
  textContent?: string;
}

export function createNode(
  type: NodeType,
  init?: CreateNodeInit,
  options: CreateNodeOptions = {},
): BaseNode {
  if (options.textContent !== undefined && type !== 'text') {
    throw new Error('Initial text content is only valid for text nodes');
  }
  const transform = { ...DEFAULT_TRANSFORM, ...init?.transform };
  return {
    id: generateId(),
    type,
    name: DEFAULT_NODE_NAMES[type],
    parentId: null,
    components: {
      ...getNodeDefaults(type, options),
      ...init,
      transform: normalizeTransformForWrite(type, transform),
      appearance: { ...DEFAULT_APPEARANCE, ...init?.appearance },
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

  return createNode('image', {
    transform: {
      x: worldX - width / 2,
      y: worldY - height / 2,
      width,
      height,
    },
    image: { src, fit: 'fill' },
  });
}
