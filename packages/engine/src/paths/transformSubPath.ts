import {
  mapAffinePoint,
  mapAffineVector,
  type Affine2D,
} from '../geometry/affine';
import type { SubPath } from '../nodes/types';

/** Transform anchors as points and relative Bezier handles as vectors. */
export function transformSubPath(subPath: SubPath, matrix: Affine2D): SubPath {
  return {
    ...subPath,
    vertices: subPath.vertices.map((vertex) => ({
      ...vertex,
      ...mapAffinePoint(matrix, vertex),
      handleIn: vertex.handleIn
        ? mapAffineVector(matrix, vertex.handleIn)
        : null,
      handleOut: vertex.handleOut
        ? mapAffineVector(matrix, vertex.handleOut)
        : null,
    })),
  };
}
