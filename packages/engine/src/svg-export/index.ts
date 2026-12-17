export { serializeNodeToSvg, serializeNodeToSvgWithImages } from './serialize';
/** The one bezier → SVG `d` writer, on its own: for a consumer that prints path data. */
export { subPathsToPathD } from './emitPath';
export type { SvgSerializationResult } from './types';
export type {
  SerializeSvgOptions,
  TextGeometryOccurrence,
  TextGeometryProvider,
  TextOutlineRun,
} from './types';
