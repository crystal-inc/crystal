import {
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

/** A bare point: its centre is its top-left. */
const POINT: PlacementSize = { width: 0, height: 0 };

/** World ↔ parent-local for a box's top-left under one parent. */
export interface ParentPlacement {
  toLocal(world: Point, size?: PlacementSize): Point;
  toWorld(local: Point, size?: PlacementSize): Point;
}

/**
 * A parent carries a box's CENTRE through its full effective affine, matching
 * the world box origin exposed by getWorldTransform and drag presence. The
 * page root uses the same coordinates as world space.
 */
export function parentPlacement(
  graph: SceneGraphLike,
  parentId: string | null,
  worldAffine: (parentId: string) => Affine2D,
): ParentPlacement {
  if (parentId && graph.getNode(parentId)) {
    const affine = worldAffine(parentId);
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
  return {
    toLocal: ({ x, y }) => ({ x, y }),
    toWorld: ({ x, y }) => ({ x, y }),
  };
}
