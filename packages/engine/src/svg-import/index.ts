export { parseSvg } from './parseSvg';
export { attachTransientChildren } from './attachTransientChildren';
export { flattenSvgSubtree } from './flattenSvgSubtree';
/** The `d`-attribute → `PathComponent` converter, on its own: a consumer that
 *  already has path data (rather than a whole SVG document) needs this without
 *  going through `parseSvg`. */
export { convertPathD } from './convertPath';
export type { SkipKind, SkippedEntry, SkipReport, ParseSvgResult, ParseSvgOptions } from './types';
