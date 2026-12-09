import type { PathComponent } from '../nodes/types';
import { computeSubPathsBounds } from '../paths/geometry';

interface PathLocalization {
  pathComp: PathComponent;
  transform: {
    x: number;
    y: number;
    width: number;
    height: number;
    rotation: number;
  };
}

/**
 * Compute the bounding box of a `PathComponent`'s vertices (including bezier
 * handle endpoints, which can bulge outside the vertex polygon), then shift
 * every vertex so its coordinates are local to that bbox. Returns the shifted
 * `PathComponent` and a transform whose `(x, y, width, height)` places the
 * path back at its original position.
 *
 * Engine `path` nodes need a meaningful transform AABB for selection /
 * hover / hit-testing — fresh-from-the-parser paths have transform
 * `(0,0,0,0)` with absolute vertex coords, which gives a degenerate 0×0
 * AABB in the layers panel and tooling. This helper closes that gap.
 *
 * Handles are stored as offsets from their anchor vertex, not absolute
 * coords — so the offset itself is preserved; only `vertex.x/y` are
 * translated.
 */
export function localizePath(pathComp: PathComponent): PathLocalization {
  const { minX, minY, maxX, maxY } = computeSubPathsBounds(pathComp.subPaths);

  // Empty path — degenerate but valid (e.g. <path d=""/>).
  if (!Number.isFinite(minX)) {
    return {
      pathComp,
      transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0 },
    };
  }

  const localized: PathComponent = {
    subPaths: pathComp.subPaths.map((sp) => ({
      ...sp,
      vertices: sp.vertices.map((v) => ({
        ...v,
        x: v.x - minX,
        y: v.y - minY,
      })),
    })),
    fillRule: pathComp.fillRule,
  };
  return {
    pathComp: localized,
    transform: {
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY,
      rotation: 0,
    },
  };
}
