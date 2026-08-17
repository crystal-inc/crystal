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
  transform?: Partial<TransformComponent>;
  appearance?: Partial<AppearanceComponent>;
};

export interface CreateNodeOptions<Type extends NodeType> {
  readonly creationProperties?: CreationPropertiesFor<Type>;
  readonly content?: NodeCreationContentByType[Type];
}

export interface CreateInstanceNodeInit {
  readonly transform: TransformComponent;
  readonly componentSetId: string;
  readonly variantId: string;
}

const DEFAULT_APPEARANCE: AppearanceComponent = {
  opacity: 1,
  visible: true,
  locked: false,
  blendMode: 'normal',
};

export function createNode<Type extends NodeType>(
  type: Type,
  init: CreateNodeInit = {},
  options: CreateNodeOptions<NoInfer<Type>> = {},
): BaseNode {
  const parsedTransform = parseTransformGeometry(
    {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      rotation: 0,
      ...init.transform,
    },
    'complete',
  );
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

/**
 * Create an inheriting component instance.
 *
 * A frame's normal appearance collections are creation defaults for a new
 * standalone frame. They must not be copied onto an instance: collection
 * presence on an instance is reserved for explicit whole-collection overrides.
 */
export function createInstanceNode(init: CreateInstanceNodeInit): BaseNode {
  const base = createNode('frame', {
    transform: init.transform,
    instance: {
      componentSetId: init.componentSetId,
      variantId: init.variantId,
    },
    instanceOverrides: { properties: [] },
  });
  const {
    fills: _fills,
    strokes: _strokes,
    effects: _effects,
    ...components
  } = base.components;
  return { ...base, components };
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
