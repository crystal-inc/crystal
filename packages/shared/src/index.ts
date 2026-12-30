export { IMPORT_ARCHIVE_LIMITS } from './utils/importArchiveLimits';
export { base64ToBytes } from './utils/base64ToBytes';
export { bytesToBase64 } from './utils/bytesToBase64';
export { generateId, setIdGenerator } from './utils/id';
export { deepFreeze } from './utils/deepFreeze';
export { differingKeys, PersistentMap } from './utils/persistentMap';
export {
  decodeDataUrl,
  encodeImageDataUrl,
  type DataUrlDecodeResult,
} from './utils/dataUrl';
export {
  computeImageHash,
  decodeStoredImageRef,
  encodeStoredImageRef,
  isLegacyImageHash,
  isStoredImageKey,
} from './utils/imageHash';
export { readFileAsDataURL, getImageDimensions } from './utils/image';
export {
  inspectFontFace,
  readVariationAxes,
  readWeightClass,
  validateSfnt,
  type FontFaceFacts,
  type SfntFormat,
  type VariationAxis,
} from './utils/sfnt';
export {
  RASTER_MIME_TYPE,
  declaredPixelCount,
  rasterHeaderSize,
  sniffRasterFormat,
  type RasterFormat,
  type RasterHeader,
  type RasterMimeType,
} from './utils/rasterHeader';
export {
  type UniformValue,
  uniformValue,
  isUniformValue,
  uniformValueOrNull,
} from './values/distributedValue';
export {
  SIDE_KEYS,
  type Side,
  type SideValues,
  type SideValue,
  type PerSideValue,
  perSideValue,
  uniformSides,
  sideValueAt,
  expandSideValue,
  withSideValue,
  mapSides,
  mapSideValue,
  cloneSideValue,
  sideValuesEqual,
  sideValueEqual,
  isPerSideValue,
} from './values/sideValue';
export {
  CORNER_KEYS,
  type Corner,
  type CornerValues,
  type CornerTuple,
  type CornerValue,
  type PerCornerValue,
  perCornerValue,
  uniformCorners,
  cornerValueAt,
  expandCornerValue,
  withCornerValue,
  mapCorners,
  mapCornerValue,
  cloneCornerValue,
  cornerValuesEqual,
  cornerValueEqual,
  isPerCornerValue,
  cornersFromTuple,
  cornersToTuple,
} from './values/cornerValue';
export {
  createRefCountedPool,
  type RefCountedPool,
} from './utils/refCountedPool';
export {
  DEV_TRACE_CHANNELS,
  devTrace,
  devTraceId,
  devTraceObjectId,
  getDevTraceStore,
  installDevTrace,
  type DevTraceChannel,
  type DevTraceDumpOptions,
  type DevTraceDetails,
  type DevTraceDetailsFactory,
  type DevTraceEntry,
  type DevTraceEvent,
  type DevTraceListener,
  type DevTraceOptions,
  type DevTraceStore,
} from './utils/devTrace';
export {
  accumulateMetricDuration,
  finiteMetricValue,
  metricHighWaterMark,
  metricRatePerSecond,
  type MetricDurationAggregate,
} from './utils/metricAggregates';
export { sortedQuantile } from './utils/quantile.mjs';
export {
  CANONICAL_JSON_LIMITS,
  type CanonicalJsonStringBudget,
  type CanonicalJsonValue,
  assertCanonicalJsonValue,
  buildCanonicalByteArray,
  canonicalJsonByteLength,
  canonicalJsonStringify,
  cloneCanonicalJson,
  copyBoundedBytes,
  copyCanonicalBytes,
  createCanonicalByteArray,
  isCanonicalByteArray,
  hashCanonicalJsonValue,
  sha256,
  sha256Bytes,
} from './canonicalJson';
export { bytesToHex, sha256Async } from './utils/digest';
export {
  EMPTY_MODIFIERS,
  hasMod,
  isApplePlatformUA,
  normalizeCanvasModifiers,
  type CanvasModifiers,
  type ModifierState,
} from './utils/modifiers';
export {
  hasPrimaryModifier,
  isKey,
  isModifierKeyEvent,
  matchKey,
  matchesModifiers,
  matchesShortcut,
  type KeyCombo,
  type KeyLike,
  type ModifierKey,
} from './utils/keyboard';
export {
  createCacheScope,
  createCachedSnapshotSource,
  type CachedSnapshotSource,
  type CacheScope,
  type CacheSlot,
} from './utils/cacheScope';
export {
  SVG_MIME,
  isSvgFile,
  isImageFile,
  isImageMime,
  imageMimeFromFileName,
  isImportableImageFile,
  isRasterImageFile,
  looksLikeSvgMarkup,
} from './utils/fileType';

export {
  createDevWorkTimingRecorder,
  measureDevWork,
  startDevWorkTiming,
  type DevWorkTiming,
  type DevWorkTimingBatch,
  type DevWorkTimingRecorder,
} from './utils/devWorkTiming';

export { isInputTarget, isInputOwnedEvent } from './dom/inputOwnership';
export {
  markInputDismissal,
  createInputDismissalClickGuard,
  wasInputDismissal,
  isInputDismissalClickBlocked,
  INPUT_DISMISSAL_BLOCKED_CLICK_ACTIONS,
  type CanvasClickAction,
} from './dom/inputDismissal';

export {
  traceAgentTransport,
  type AgentTransportStage,
  type AgentTransportMetadata,
} from './utils/agentTransportTrace';
export { nextUntilAborted } from './utils/nextUntilAborted';
