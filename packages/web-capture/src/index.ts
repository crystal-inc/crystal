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
  CaptureControlChangedPageError,
  CaptureFailedError,
  CaptureLimitError,
  CaptureRootNotFoundError,
  CaptureTimeoutError,
  type CaptureHost,
  type LoadedAssetKind,
  type LoadedStyleSheet,
  type VisualRegionRequest,
  type VisualRegionSession,
} from './capture-host';
export { capturePage, preparePageCapture } from './capture-page';
export type {
  CaptureMetrics,
  CapturePageOptions,
  CaptureResult,
  CaptureRoot,
  PreparedPageCapture,
  PreparePageCaptureOptions,
} from './capture-options';
export {
  capturedResourceByteLimit,
  DEFAULT_CAPTURE_LIMITS,
  type CaptureLimits,
} from './capture-limits';
export { assertCapturePixelBudget } from './pipeline/pixel-budget';
export { raceAbort, withinMs } from './capture-deadline';
export { fetchAssetInPage } from './in-page/fetch-asset';
export { rasterizeSvgFillInPage } from './in-page/rasterize-svg-fill';
export { releaseCaptureState } from './in-page/release-state';
export { listProtectedStyleSheetUrls } from './in-page/list-protected-style-sheets';
export { extractCssImportUrls } from './resources/css-import-urls';
export {
  isolateVisualRegion,
  restoreVisualRegion,
  shiftVisualRegion,
  visualRegionClip,
  type IsolateVisualRegionArgs,
  type ShiftVisualRegionArgs,
  type VisualRegionClip,
} from './in-page/visual-region';
export {
  SWITCH_VISUAL_REGION_SCRIPT,
  RESTORE_VISUAL_REGION_SESSION_SCRIPT,
  type VisualRegionViewport,
} from './in-page/visual-region-session';
export { MAX_CONCURRENT_FONT_JOBS } from './fonts/capture-source-fonts';
export {
  createFontNormalizer,
  type FontWasmLoaders,
  type NormalizedFont,
  type NormalizeFontRequest,
  type OnFontLost,
} from './fonts/font-normalizer';
