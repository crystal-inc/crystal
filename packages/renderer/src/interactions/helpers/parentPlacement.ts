import {
  getParentWorldOffset,
  invertAffine,
  mapAffinePoint,
  type Affine2D,
  type Point,
} from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';

export interface PlacementSize {
  readonly width: number;
  readonly height: number;
}

/** A bare point: its centre is its top-left, so both parent rules agree on it. */
const POINT: PlacementSize = { width: 0, height: 0 };

/** World ↔ parent-local for a box's top-left under one parent. */
export interface ParentPlacement {
  toLocal(world: Point, size?: PlacementSize): Point;
  toWorld(local: Point, size?: PlacementSize): Point;
}

/**
 * An Auto Layout parent carries a box's CENTRE through its full effective
 * affine, so rotation and skew place it exactly; any other parent (and the
 * page root) translates by its world offset.
 */
export function parentPlacement(
  graph: SceneGraphLike,
  parentId: string | null,
  autoLayoutAffine: (parentId: string) => Affine2D,
): ParentPlacement {
  if (parentId && graph.getNode(parentId)?.components.children?.flexLayout) {
    const affine = autoLayoutAffine(parentId);
    let inverse: Affine2D | null = null;
    const viaCentre = (
      map: Affine2D,
      { x, y }: Point,
      { width, height }: PlacementSize,
    ): Point => {
      const centre = mapAffinePoint(map, {
        x: x + width / 2,
        y: y + height / 2,
      });
      return { x: centre.x - width / 2, y: centre.y - height / 2 };
    };
    return {
      toLocal: (world, size = POINT) =>
        viaCentre((inverse ??= invertAffine(affine)), world, size),
      toWorld: (local, size = POINT) => viaCentre(affine, local, size),
    };
  }
  const offset = getParentWorldOffset(graph, parentId);
  return {
    toLocal: (world) => ({ x: world.x - offset.x, y: world.y - offset.y }),
    toWorld: (local) => ({ x: local.x + offset.x, y: local.y + offset.y }),
  };
}
