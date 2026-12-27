export { parseSvg } from './parseSvg';
export { SvgLayerLimitError } from './layerBudget';
export { attachTransientChildren } from './attachTransientChildren';
/** The `d`-attribute → `PathComponent` converter, on its own: a consumer that
 *  already has path data (rather than a whole SVG document) needs this without
 *  going through `parseSvg`. */
export { convertPathD, pathDataError } from './convertPath';
/** viewBox space → element space, as an `<svg>` maps its content (`preserveAspectRatio`). */
export {
  computeViewBoxTransform,
  viewBoxAffine,
  parsePreserveAspectRatio,
  parseViewBox,
  type PreserveAspectRatio,
  type ViewBox,
} from './buildFrameNode';
export type {
  SkipKind,
  SkippedEntry,
  SkipReport,
  ParseSvgResult,
  ParseSvgOptions,
} from './types';
