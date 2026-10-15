export {
  captureDomSnapshot,
  CAPTURE_IGNORE_ATTRIBUTE,
  type DomLayer,
  type DomSnapshot,
  type DomSnapshotOptions,
} from './dom-snapshot';
export {
  extractPageLayers,
  dataUrlPayloadBytes,
  type ExtractPageLayersDeps,
  type PageLayerExtractionV1,
} from './extract-page-layers';
export {
  CaptureLimitError,
  CaptureTimeoutError,
  type CaptureHost,
  type VisualRegionRequest,
} from './capture-host';
export { DEFAULT_CAPTURE_LIMITS, type CaptureLimits } from './capture-limits';
export { raceAbort, withinMs } from './capture-deadline';
export { fetchAssetInPage } from './in-page/fetch-asset';
export { rasterizeSvgFillInPage } from './in-page/rasterize-svg-fill';
export { releaseCaptureState } from './in-page/release-state';
export {
  createFontNormalizer,
  type FontWasmLoaders,
  type NormalizedFont,
  type NormalizeFontRequest,
} from './fonts/font-normalizer';
