import { borderRegion, type RectCornerRadii } from '@repo/engine/geometry';
import {
  getGeometryConfig,
  type BaseNode,
  type NodeComponents,
  type SubPath,
} from '@repo/engine/nodes';
import type { Stroke } from '@repo/paint';
import { cornersToTuple, expandCornerValue } from '@repo/shared';

export function cornerRadiusToWireTuple(
  corner: NodeComponents['cornerRadius'],
): readonly [number, number, number, number] {
  if (corner === undefined) return [0, 0, 0, 0];
  return cornersToTuple(expandCornerValue(corner.cornerRadius));
}

export function borderContourFor(
  node: BaseNode,
  stroke: Stroke,
): SubPath[] | undefined {
  if (stroke.weight.kind !== 'per-side') return undefined;
  if (getGeometryConfig(node).primitive !== 'rect') return undefined;
  const transform = node.components.transform;
  const [topLeft, topRight, bottomRight, bottomLeft] = cornerRadiusToWireTuple(
    node.components.cornerRadius,
  );
  const radii: RectCornerRadii = {
    topLeft,
    topRight,
    bottomRight,
    bottomLeft,
  };
  const contour = borderRegion(
    { width: transform.width, height: transform.height },
    radii,
    stroke.weight,
    stroke.position,
  );
  return contour.length > 0 ? contour : undefined;
}
