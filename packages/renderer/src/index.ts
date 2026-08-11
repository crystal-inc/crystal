// packages/renderer/src/index.ts
// Types
export type {
  CanvasStateProvider,
  DirtyFlags,
  InteractionMode,
  EditingState,
  CanvasBackgroundState,
  TextEditingEntrySelection,
} from './types';
export { createCreationPropertiesResolver } from './types';
export {
  hoveredNodeId,
  nodeSceneTarget,
  nodeSceneTargets,
  selectedNodeIds,
  type RendererSceneSelection,
} from './selection/projectSceneSelection';
export type {
  Disposable,
  EnginePlugin,
  SharedEngineContext,
} from './core/EnginePlugin';
export type {
  PresenceProvider,
  GesturePresence,
  GestureKind,
  NodeComponentOverride,
  KeyedPresence,
} from './core/PresenceProvider';
// Local canvas-preference preview slot.
export { CANVAS_BACKGROUND_GESTURE_SLOT } from './core/PresenceProvider';
export { getEffectiveWorldCorners } from './core/effectiveTransform';
export type {
  InputHandler,
  InteractionCancelReason,
} from './interactions/InteractionLayer';
export type { EngineSystem } from './systems/SystemLayer';

// Core
export { EngineLayer } from './core/EngineLayer';
export { DirtyTracker } from './core/DirtyTracker';
export {
  quantizeZoom,
  lodFlagsFor,
  nextLodFlags,
  FULL_DETAIL,
  LOD_LADDER,
  type LodFlags,
} from './core/lod';

// Render-core engine — the SOLE production renderer (drives @repo/render-core:
// WASM/WebGL in a browser, native Metal over IPC in Tauri). The host injects the
// loaded render-core handle.
export {
  RenderCoreCanvasEngine,
  type RenderCoreHandle,
  type FrameMetricsSink,
  type FrameMetricsSample,
} from './render-core/RenderCoreCanvasEngine';
export type { RenderCoreHost } from './render-core/RenderCoreHost';
// Raster-export channel (X2 → Phase-7 export layer E). `RenderCoreCanvasEngine
// .getExportChannel()` returns an `ExportChannel`; the host registers it into its
// export seam. `RenderCoreExportExports` is the wasm-export shape the host injects
// via `RenderCoreHandle.rasterExport`.
export {
  createRenderCoreExportChannel,
  createStubExportChannel,
  NativeExportTransport,
  EXPORT_FORMAT_CODE,
  DEFAULT_JPEG_QUALITY,
  type ExportChannel,
  ExportStepScheduler,
  type ExportFormat,
  type ExportNodeOptions,
  type PdfExportNodeOptions,
  type PdfExportResourceLimits,
  type RasterExportNodeOptions,
  type ExportRegionOptions,
  type ExportNodeIdResolver,
  type ResolvedExportNode,
  type ExportTransport,
  type ExportTicket,
  type ExportRequest,
  type RenderCoreExportExports,
  type NativeExportInvoke,
  type NativeExportTransportOptions,
} from './render-core/readback/ExportChannel';
export {
  parseFrameMetrics,
  FRAME_METRICS_BYTES,
  PAINT_BREAKDOWN_ZERO,
  type FrameMetricsSnapshot,
  type PaintBreakdown,
} from './render-core/readback/FrameMetricsSnapshot';
export { ChromeProducer } from './render-core/chrome/ChromeProducer';
export { SnapGuideStore } from './render-core/chrome/SnapGuideStore';
export type { ViewportSink } from './systems/ViewportManager';

// Layers
export { SystemLayer } from './systems/SystemLayer';
export {
  InteractionLayer,
  BaseInputHandler,
} from './interactions/InteractionLayer';

// Systems
export { ViewportManager } from './systems/ViewportManager';
export { CursorManager } from './systems/CursorManager';
export {
  SceneGeometryProjection,
  SceneGeometrySystem,
  LayoutLiveEditSession,
  type GeometryProjectionDiagnostic,
  type GeometryProjectionOptions,
  type GeometryProjectionResult,
  type GeometryReadView,
  type GeometrySize,
  type GeometryStage,
  type GeometryStageContext,
  type LayoutLiveEditUpdate,
  type SceneGeometryPlan,
} from './systems/SceneGeometryProjection';
export {
  SpatialIndexSystem,
  reconcileSpatialIndex,
} from './systems/SpatialIndexSystem';
export { LodSystem } from './systems/LodSystem';

// Handlers
export { NavigationHandler } from './interactions/handlers/NavigationHandler';
export { CreationHandler } from './interactions/handlers/CreationHandler';
export { ClipboardHandler } from './interactions/handlers/ClipboardHandler';
export { setInternalClipboard } from './shortcuts/actions';
export { SelectionHandler } from './interactions/handlers/SelectionHandler';
export { KeyboardHandler } from './shortcuts/KeyboardHandler';
export { EyedropperHandler } from './interactions/EyedropperHandler';
export { PenCreationHandler } from './interactions/handlers/PenCreationHandler';
export { PencilCreationHandler } from './interactions/handlers/PencilCreationHandler';

export {
  LiveEditSession,
  LiveEditCommitTargetChangedError,
  type LiveEditCancelReason,
  type LiveEditProjection,
  type LiveEditSessionOptions,
} from './interactions/LiveEditSession';
export { NodeLiveEditSession } from './interactions/NodeLiveEditSession';
export { SceneLiveEditSession } from './interactions/SceneLiveEditSession';
export {
  StagedPathCreation,
  type StagedPathCreationOptions,
} from './interactions/StagedPathCreation';
export type {
  NodeLiveEditFinalize,
  NodeLiveEditIntent,
  OverlayBackend,
} from './interactions/NodeLiveEditSession';
// The gesture's commit write path — WORLD transforms convert x/y to local;
// explicitly local transform ids write verbatim; collections write item-wise.
// Reused by the product's `useLiveEditSession` so preview and typed edits share
// ONE write model.
export { writeOverridesToGraph } from './interactions/writeOverrides';
export {
  publishedSelectionFlipPatches,
  type PublishedSelectionFlipInput,
} from './interactions/gestures/publishedSelectionFlipPatches';

export { calculateActiveFontCap } from './shapes/text/harfbuzzjs/calculateActiveFontCap';
export {
  onFontRegistered,
  getAllRegistered,
  isBundledFont,
  isCodepointCovered,
} from './shapes/text/harfbuzzjs/fontRegistry';
export type { RegisteredFont } from './shapes/text/harfbuzzjs/fontRegistry';
// CSS font-family string helper — quotes the family + appends the same
// Inter / sans-serif fallback chain `buildCanvasFontString` uses. Surface
// from the barrel so apps that set fontFamily on DOM elements (PM
// contenteditable, font-picker preview rows) stay in lockstep with the
// renderer's canvas-side measurement and avoid metric drift when a font
// hasn't loaded yet.
export { fontFamilyWithFallback } from './shapes/text/fontString';
// Narrowed export surface — only the font-registry symbols the client product actually
// uses are part of the public renderer API. Internal callers import from the
// deep path directly, so nothing inside the package depends on the barrel
// for these.
export {
  registerFont,
  setCurrentDocFontCount,
  FONT_REGISTRY_HARD_CAP,
  type RegisterFontOptions,
} from './shapes/text/harfbuzzjs/fontRegistry';

// Lazy font catalog + loader + document pre-scan. Apps/web composes these
// at workspace boot — the manifest is host-supplied (Google Fonts subset,
// brand library, on-prem mirror), the loader is the lazy fetcher, and the
// scanner extracts every (family, weight, italic) tuple the open doc
// references so they can be warmed in parallel before first render.
export {
  type FontManifest,
  type FontManifestEntry,
} from './shapes/text/fonts/manifest';
export {
  createFontLoader,
  type FontLoader,
  type FontLoaderOptions,
  type FontLoadState,
} from './shapes/text/fonts/fontLoader';
export {
  loadCachedFonts,
  touchFont,
  type CachedFontEntry,
} from './shapes/text/fonts/fontPersistence';
export { attachFontLoadObserver } from './shapes/text/fonts/fontLoadObserver';

/**
 * Eagerly start loading harfbuzzjs. Apps that know they'll render text
 * should call this at workspace mount to overlap module init with font
 * fetches + initial render — without it, harfbuzzjs only initializes
 * inside the first `registerFont`, serializing the two steps.
 */
export { loadHarfBuzz, getHarfBuzz } from './shapes/text/harfbuzzjs/loader';
