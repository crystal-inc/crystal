import { borderRegion, type RectCornerRadii } from '@repo/engine/geometry';
import {
  getGeometryConfig,
  type BaseNode,
  type NodeComponents,
  type PathComponent,
  type RadialShapeComponent,
  type SubPath,
} from '@repo/engine/nodes';
import type { Stroke } from '@repo/paint';
import { cornersToTuple, expandCornerValue } from '@repo/shared';
import type { RadialWireData } from './encodeSections';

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

/**
 * The canonical node primitive owns its geometry section. This prevents stale
 * component data from crossing the renderer boundary as both PATH and RADIAL:
 * polygon/star own RADIAL, authored paths own PATH, and every other primitive
 * owns neither of these sections.
 */
export function geometryWireSectionFor(
  node: BaseNode,
):
  | { kind: 'path'; path: PathComponent }
  | { kind: 'radial'; radial: RadialWireData }
  | undefined {
  switch (getGeometryConfig(node).primitive) {
    case 'path': {
      const path = node.components.path;
      return path !== undefined && path.subPaths.length > 0
        ? { kind: 'path', path }
        : undefined;
    }
    case 'radial': {
      const radial: RadialShapeComponent | undefined =
        node.components.radialShape;
      return radial !== undefined ? { kind: 'radial', radial } : undefined;
    }
    default:
      return undefined;
  }
}
