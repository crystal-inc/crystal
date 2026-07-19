export { generateId, setIdGenerator } from './utils/id';
export { deepFreeze } from './utils/deepFreeze';
export { decodeDataUrl, type DataUrlDecodeResult } from './utils/dataUrl';
export { computeImageHash } from './utils/imageHash';
export { readFileAsDataURL, getImageDimensions } from './utils/image';
export {
  EDGE_KEYS,
  type Edge,
  type EdgeValues,
  uniformEdges,
  mapEdges,
  edgeValuesEqual,
} from './utils/edgeValues';
export { type CornerValues } from './utils/cornerValues';
export {
  type UniformValue,
  type PerSideValue,
  type PerCornerValue,
  uniformValue,
  perSideValue,
  perCornerValue,
} from './utils/distributedValue';
export { createRefCountedPool, type RefCountedPool } from './utils/refCountedPool';
export { hasMod } from './utils/modifiers';
export {
  SVG_MIME,
  isSvgFile,
  isImageFile,
  isImageMime,
  isRasterImageFile,
  looksLikeSvgMarkup,
} from './utils/fileType';
