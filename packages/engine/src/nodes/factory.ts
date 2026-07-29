import type {
  AppearanceComponent,
  BaseNode,
  NodeComponents,
  NodeType,
  TransformComponent,
} from './types';
import {
  DEFAULT_TRANSFORM,
  DEFAULT_APPEARANCE,
} from './defaults';
import { normalizeTransformForWrite } from './normalizeTransformForWrite';
import { generateId } from '@repo/shared';
import {
  DEFAULT_TEXT_CREATION_DEFAULTS,
  type TextCreationDefaults,
} from './text/textCreationDefaults';
import { getNodeDefaultsDefinition } from './typeConfig/accessors';

export type CreateNodeInit = Partial<Omit<NodeComponents, 'transform' | 'appearance'>> & {
  transform?: Partial<TransformComponent>;
  appearance?: Partial<AppearanceComponent>;
};

export interface CreateNodeOptions {
  textCreationDefaults?: TextCreationDefaults;
  textContent?: string;
}

type NonTextNodeType = Exclude<NodeType, 'text'>;

function createNonTextDefaultComponents<Type extends NonTextNodeType>(
  type: Type,
  transform: TransformComponent,
): Partial<Omit<NodeComponents, 'transform' | 'appearance'>> {
  return getNodeDefaultsDefinition(type).createComponents({
    transform,
    creationProperties: null,
    content: undefined,
  });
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
  const normalizedTransform = normalizeTransformForWrite(type, transform);
  const defaultsDefinition = getNodeDefaultsDefinition(type);
  const defaultComponents =
    type === 'text'
      ? getNodeDefaultsDefinition('text').createComponents({
          transform: normalizedTransform,
          creationProperties:
            options.textCreationDefaults ?? DEFAULT_TEXT_CREATION_DEFAULTS,
          content: { textContent: options.textContent },
        })
      : createNonTextDefaultComponents(type, normalizedTransform);

  return {
    id: generateId(),
    type,
    name: defaultsDefinition.name,
    parentId: null,
    components: {
      ...defaultComponents,
      ...init,
      transform: normalizedTransform,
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
