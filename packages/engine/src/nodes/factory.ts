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

type RequiredTransformField = Exclude<
  keyof TransformComponent,
  'flipHorizontal'
>;

const REQUIRED_TRANSFORM_FIELD_SET = {
  x: true,
  y: true,
  width: true,
  height: true,
  rotation: true,
} satisfies Record<RequiredTransformField, true>;

const REQUIRED_TRANSFORM_FIELDS = Object.keys(
  REQUIRED_TRANSFORM_FIELD_SET,
) as RequiredTransformField[];

function parseCompleteTransform(transform: unknown): TransformComponent {
  if (typeof transform !== 'object' || transform === null) {
    throw new Error('createNode requires a complete transform');
  }

  const candidate = transform as Record<PropertyKey, unknown>;
  const captured: Partial<Record<RequiredTransformField, number>> = {};
  for (const field of REQUIRED_TRANSFORM_FIELDS) {
    if (!Object.prototype.propertyIsEnumerable.call(candidate, field)) {
      throw new Error('createNode requires a complete transform');
    }
    const value = candidate[field];
    if (typeof value !== 'number') {
      throw new Error('createNode requires a complete transform');
    }
    if (!Number.isFinite(value)) {
      throw new Error(`Transform ${field} must be finite`);
    }
    captured[field] = value;
  }

  const complete = captured as Record<RequiredTransformField, number>;
  if (complete.width < 0 || complete.height < 0) {
    throw new Error('Transform width and height must be non-negative');
  }

  const canonicalTransform: TransformComponent = {
    x: complete.x,
    y: complete.y,
    width: complete.width,
    height: complete.height,
    rotation: complete.rotation,
  };

  if ('flipHorizontal' in candidate) {
    if (
      !Object.prototype.propertyIsEnumerable.call(candidate, 'flipHorizontal')
    ) {
      throw new Error(
        'Transform flipHorizontal must be an own enumerable boolean property',
      );
    }
    const flipHorizontal = candidate.flipHorizontal;
    if (typeof flipHorizontal !== 'boolean') {
      throw new Error(
        'Transform flipHorizontal must be an own enumerable boolean property',
      );
    }
    canonicalTransform.flipHorizontal = flipHorizontal;
  }

  return canonicalTransform;
}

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
  const completeTransform = parseCompleteTransform(init?.transform);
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
