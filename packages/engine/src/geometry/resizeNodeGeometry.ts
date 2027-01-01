import { getGeometryConfig } from '../nodes/typeConfig/accessors';
import type {
  BaseNode,
  NodeComponents,
  TransformComponent,
} from '../nodes/types';
import { transformSubPath } from '../paths/transformSubPath';
import { scaleAffine } from './affine';

export type NodeGeometryResize = Pick<NodeComponents, 'points' | 'path'>;

/** Resize baked local geometry from its baseline box; other shapes derive it from size. */
export function resizeNodeGeometry(
  node: BaseNode,
  size: Partial<Pick<TransformComponent, 'width' | 'height'>>,
): NodeGeometryResize | undefined {
  const current = node.components.transform;
  const width = size.width ?? current.width;
  const height = size.height ?? current.height;
  if (width === current.width && height === current.height) return undefined;
  // A zero extent has no ratio. Preserve its geometry instead of inventing one.
  const scaleX = current.width === 0 ? 1 : width / current.width;
  const scaleY = current.height === 0 ? 1 : height / current.height;
  const primitive = getGeometryConfig(node).primitive;
  if (primitive === 'polyline' && node.components.points) {
    return {
      points: {
        points: node.components.points.points.map(
          ([x, y]): [number, number] => [x * scaleX, y * scaleY],
        ),
      },
    };
  }
  if (primitive === 'path' && node.components.path) {
    const matrix = scaleAffine(scaleX, scaleY);
    return {
      path: {
        ...node.components.path,
        subPaths: node.components.path.subPaths.map((subPath) =>
          transformSubPath(subPath, matrix),
        ),
      },
    };
  }
  return undefined;
}

/**
 * `shown` is `source` at another size: its baked geometry, still drawn for the
 * source's box, resized to its own. The same node where nothing is baked.
 */
export function withGeometryAtItsSize<Node extends BaseNode>(
  shown: Node,
  source: BaseNode,
): Node {
  const geometry = resizeNodeGeometry(
    {
      ...shown,
      components: {
        ...shown.components,
        transform: source.components.transform,
      },
    },
    shown.components.transform,
  );
  return geometry === undefined
    ? shown
    : { ...shown, components: { ...shown.components, ...geometry } };
}
