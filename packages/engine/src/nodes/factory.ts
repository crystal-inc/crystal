import type {
  AppearanceComponent,
  BaseNode,
  NodeComponents,
  NodeType,
  TransformComponent,
} from './types';
import { normalizeTransformForWrite } from './normalizeTransformForWrite';
import { generateId } from '@repo/shared';
import {
  DEFAULT_TEXT_CREATION_DEFAULTS,
  type TextCreationDefaults,
} from './text/textCreationDefaults';
import { getNodeDefaultsDefinition } from './typeConfig/accessors';
import { parseTransformGeometry } from './parseTransformGeometry';

export type CreateNodeInit = Partial<
  Omit<NodeComponents, 'transform' | 'appearance'>
> & {
  transform: TransformComponent;
  appearance?: Partial<AppearanceComponent>;
};

export interface CreateNodeOptions {
  textCreationDefaults?: TextCreationDefaults;
  textContent?: string;
}

type NonTextNodeType = Exclude<NodeType, 'text'>;

const DEFAULT_APPEARANCE: AppearanceComponent = {
  opacity: 1,
  visible: true,
  locked: false,
  blendMode: 'normal',
};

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

export function createNode<Type extends NodeType>(
  type: Type,
  init: CreateNodeInit,
  options: CreateNodeOptions = {},
): BaseNode {
  if (options.textContent !== undefined && type !== 'text') {
    throw new Error('Initial text content is only valid for text nodes');
  }
  const parsedTransform = parseTransformGeometry(init?.transform, 'complete');
  if (!parsedTransform.ok) throw new Error(parsedTransform.error.message);
  const completeTransform = parsedTransform.value;
  const normalizedTransform = normalizeTransformForWrite(
    type,
    completeTransform,
  );
  const defaultsDefinition = getNodeDefaultsDefinition(type);
  const appearance = { ...DEFAULT_APPEARANCE, ...init.appearance };
  const {
    transform: _transform,
    appearance: _appearance,
    ...componentOverrides
  } = init;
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
      appearance,
      ...defaultComponents,
      ...componentOverrides,
      transform: normalizedTransform,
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
      rotation: 0,
    },
    image: { src, fit: 'fill' },
  });
}
