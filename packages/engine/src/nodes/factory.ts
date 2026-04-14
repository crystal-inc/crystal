import type { BaseNode, NodeComponents, NodeType, TransformComponent } from './types';
import { NODE_DEFAULTS, DEFAULT_TRANSFORM, DEFAULT_APPEARANCE } from './defaults';
import { roundTransform } from './roundTransform';

let idCounter = 0;
let idGenerator: () => string = () => `node_${++idCounter}`;

export function setIdGenerator(fn: () => string): void {
  idGenerator = fn;
}

export function generateId(): string {
  return idGenerator();
}

export function createNode(
  type: NodeType,
  transform?: Partial<TransformComponent>,
  overrides?: Partial<NodeComponents>,
): BaseNode {
  const defaults = NODE_DEFAULTS[type] ?? {};
  return {
    id: idGenerator(),
    type,
    name: type,
    parentId: null,
    components: {
      transform: roundTransform({ ...DEFAULT_TRANSFORM, ...transform }),
      appearance: { ...DEFAULT_APPEARANCE },
      ...structuredClone(defaults),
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
