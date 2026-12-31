export { simplifyPath, fitCurve, smoothingToTolerance } from './smoothing';
export {
  rectToSubPath,
  ellipseToSubPath,
  lineToSubPath,
  type RectCorners,
} from './conversion';
export { distanceToSubPaths, distanceToDrawnOutline } from './hitGeometry';
export { editPathSubPaths } from './editing';
export type { PathEdit, PathVertexRef } from './editing';
export {
  booleanUnion,
  booleanSubtract,
  booleanIntersect,
  booleanExclude,
} from './boolean';
export { combineShapes } from './combineShapes';
export {
  computeVertexBounds,
  computeSubPathsBounds,
  normalizeVertices,
  normalizeSubPaths,
  nodeToSubPaths,
} from './geometry';
export type { PathBounds } from './geometry';

export { transformSubPath } from './transformSubPath';
