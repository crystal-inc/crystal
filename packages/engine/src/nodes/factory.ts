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
  getNodeDefaultsDefinition,
  parseNodeCreationContent,
  resolveCreationPropertiesForType,
} from './typeConfig/accessors';
import type {
  CreationPropertiesFor,
  NodeCreationContentByType,
} from './typeConfig/creationPropertyTypes';
import { parseTransformGeometry } from './parseTransformGeometry';

export type CreateNodeInit = Partial<
  Omit<NodeComponents, 'transform' | 'appearance'>
> & {
  transform: TransformComponent;
  appearance?: Partial<AppearanceComponent>;
};

export interface CreateNodeOptions<Type extends NodeType> {
  readonly creationProperties?: CreationPropertiesFor<Type>;
  readonly content?: NodeCreationContentByType[Type];
}

const DEFAULT_APPEARANCE: AppearanceComponent = {
  opacity: 1,
  visible: true,
  locked: false,
  blendMode: 'normal',
};

export function createNode<Type extends NodeType>(
  type: Type,
  init: CreateNodeInit,
  options: CreateNodeOptions<NoInfer<Type>> = {},
): BaseNode {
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
  const defaultComponents = defaultsDefinition.createComponents({
    transform: normalizedTransform,
    creationProperties: resolveCreationPropertiesForType(
      type,
      options.creationProperties,
    ),
    content: parseNodeCreationContent(type, options.content),
  });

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
