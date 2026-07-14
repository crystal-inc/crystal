// packages/renderer/src/index.ts
// Types
export type { CanvasStateProvider, DirtyFlags, InteractionMode, EditingState, CanvasBackgroundState } from './types';
export type { Disposable, EnginePlugin, EngineContext, SharedEngineContext } from './core/EnginePlugin';
export type {
  PresenceProvider,
  GesturePresence,
  GestureKind,
  NodeComponentOverride,
  KeyedPresence,
} from './core/PresenceProvider';
// Gesture docState keyed-slot constants (single source of truth for the
// `gesture/…` slots a LiveGesture docState preview lands on).
export {
  GESTURE_KEYED_PREFIX,
  CANVAS_BACKGROUND_DOC_STATE_KEY,
  CANVAS_BACKGROUND_GESTURE_SLOT,
} from './core/PresenceProvider';
export type { InputHandler } from './interactions/InteractionLayer';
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

// Engine
export { CanvasEngine } from './CanvasEngine';

// Forked render-core engine (drives @repo/render-core instead of PixiJS, behind
// the flip flag — default OFF). The host injects the loaded render-core handle.
export {
  RenderCoreCanvasEngine,
  type RenderCoreHandle,
  type FrameMetricsSink,
  type FrameMetricsSample,
} from './render-core/RenderCoreCanvasEngine';
export type { RenderCoreHost } from './render-core/RenderCoreHost';
export {
  preflightSceneRasterizerRequest,
  type PreparedSceneRasterizerRequest,
  type SceneRasterizer,
  type SceneRasterizerArtifact,
  type SceneRasterizerDiagnostic,
  type SceneRasterizerError,
  type SceneRasterizerHost,
  type SceneRasterizerHostArtifact,
  type SceneRasterizerHostFactory,
  type SceneRasterizerHostMetadata,
  type SceneRasterizerHostSession,
  type SceneRasterizerResourceTraceEntry,
  type SceneRasterizerActiveVariableModeTrace,
  type SceneRasterizerEncodedPng,
  type SceneRasterizerEncodeOptions,
  type SceneRasterizerOrderedRootExport,
  type SceneRasterizerRootExport,
  type SceneRasterizerRootExportRequest,
  type SceneRasterizerRootOptions,
  type SceneRasterizerVariableState,
  type SceneRasterizerOptions,
  type SceneRasterizerPreflightError,
  type SceneRasterizerPreflightResult,
  type SceneRasterizerRequest,
  type SceneRasterizerResult,
} from './render-core/SceneRasterizer';
export {
  createSceneRasterizer,
  type CreateSceneRasterizerDependencies,
} from './render-core/createSceneRasterizer';
export { sha256 } from './render-core/sha256';
export { getSceneExportBounds } from './render-core/sceneExportBounds';
export {
  CANDIDATE_RENDER_LIMITS,
  isCandidateDimensionWithinLimits,
  isCandidateOutputBytesWithinLimits,
  isCandidatePixelCountWithinLimits,
  isCandidateResourceBudgetWithinLimits,
  isCandidateRootCountWithinLimits,
  isCandidateScaleWithinLimits,
  isCandidateWallTimeWithinLimits,
} from './render-core/candidateRenderLimits';
export {
  createFrozenSceneResourceSource,
  createProductSceneResourceSource,
  type FrozenSceneResourceSource,
  type ProductSceneResourceSource,
  type SceneAssetResource,
  type SceneFontKey,
  type SceneFontResource,
  type SceneResourceSource,
} from './render-core/SceneResourceSource';
export {
  collectSceneResources,
  type CollectedSceneResources,
} from './render-core/collectSceneResources';
// Raster-export channel (X2 → Phase-7 export layer E). `RenderCoreCanvasEngine
// .getExportChannel()` returns an `ExportChannel`; the host registers it into its
// export seam. `RenderCoreExportExports` is the wasm-export shape the host injects
// via `RenderCoreHandle.rasterExport`.
export {
  createRenderCoreExportChannel,
  createAsyncRenderCoreExportChannel,
  createStubExportChannel,
  EXPORT_FORMAT_CODE,
  DEFAULT_JPEG_QUALITY,
  type ExportChannel,
  type SyncExportChannel,
  type ExportFormat,
  type ExportNodeOptions,
  type ExportNodeIdResolver,
  type RenderCoreExportBounds,
  type RenderCoreExportResult,
  type RenderCoreExportExports,
  type RenderCoreAsyncExport,
} from './render-core/ExportChannel';
export {
  parseFrameMetrics,
  FRAME_METRICS_BYTES,
  PAINT_BREAKDOWN_ZERO,
  type FrameMetricsSnapshot,
  type PaintBreakdown,
} from './render-core/FrameMetricsSnapshot';
export { ChromeProducer } from './render-core/ChromeProducer';
export { SnapGuideStore } from './render-core/SnapGuideStore';
export type { ViewportSink } from './systems/ViewportManager';

// Layers
export { SystemLayer } from './systems/SystemLayer';
export { InteractionLayer, BaseInputHandler } from './interactions/InteractionLayer';
export { RenderingLayer, BaseRenderer } from './rendering/RenderingLayer';

// Systems
export { ViewportManager } from './systems/ViewportManager';
export { CursorManager } from './systems/CursorManager';
export { BoundsFitSystem } from './systems/BoundsFitSystem';
export { AutoLayoutSystem } from './systems/AutoLayoutSystem';
export { ConstraintsSystem } from './systems/ConstraintsSystem';
export { TextAutoResizeSystem } from './systems/TextAutoResizeSystem';
export { SpatialIndexSystem, reconcileSpatialIndex } from './systems/SpatialIndexSystem';
export { LodSystem } from './systems/LodSystem';

// Renderers
export { BackgroundRenderer } from './rendering/BackgroundRenderer';
export { NodeSyncRenderer } from './rendering/NodeSyncRenderer';
export { SelectionRenderer } from './rendering/SelectionRenderer';
export { HoverRenderer } from './rendering/HoverRenderer';
export { ContainerLabelRenderer } from './rendering/ContainerLabelRenderer';
export { MarqueeRenderer } from './rendering/MarqueeRenderer';
export { CornerRadiusRenderer } from './rendering/CornerRadiusRenderer';
export { PathEditRenderer } from './rendering/PathEditRenderer';
export { PenPreviewRenderer } from './rendering/PenPreviewRenderer';
export { PencilPreviewRenderer } from './rendering/PencilPreviewRenderer';
export { SnapRenderer } from './rendering/SnapRenderer';
export { InstanceRenderer } from './rendering/InstanceRenderer';

// Handlers
export { NavigationHandler } from './interactions/handlers/NavigationHandler';
export { CreationHandler } from './interactions/handlers/CreationHandler';
export { ClipboardHandler } from './interactions/handlers/ClipboardHandler';
export { SelectionHandler } from './interactions/handlers/SelectionHandler';
export { KeyboardHandler } from './shortcuts/KeyboardHandler';
export { EyedropperHandler } from './interactions/EyedropperHandler';
export { PenCreationHandler } from './interactions/handlers/PenCreationHandler';
export { PencilCreationHandler } from './interactions/handlers/PencilCreationHandler';

// Live-gesture primitive (begin / preview / commit / cancel) — shared by canvas
// gestures AND the property panel's live-edit binding (apps/web `useLiveGesture`).
export { LiveGesture } from './interactions/LiveGesture';
export type { GestureTarget, OverlayBackend } from './interactions/LiveGesture';
// The gesture's commit write path — a WORLD-space override map → committed graph
// (transform x/y world→local, collections item-wise). Reused by apps/web's
// `useLiveGesture` for the discrete typed-edit path so preview and typed edits
// share ONE write model.
export { writeOverridesToGraph, writeDocStateOverrides } from './interactions/writeOverrides';

// Shapes
export { ShapeFactory } from './shapes/ShapeFactory';
export { BaseShape, clearPatternCache } from './shapes/BaseShape';
export { RectShape } from './shapes/RectShape';
export { EllipseShape } from './shapes/EllipseShape';
export { FrameShape } from './shapes/FrameShape';
export { TextShape } from './shapes/text/render/textShape';
// MSDF font registry. The SDF worker bakes each (family, weight, italic)
// tuple via msdfgen-wasm (see ./sdf/*) and registers the resulting
// BitmapFont here so `TextShape.buildSprites` can dispatch per-run to
// PixiJS's native SDF pipeline. Single unified pipeline — Inter and every
// other font flow through the same worker bake path.
export {
  registerMsdfFont,
  clearMsdfFontEntry,
  hasMsdfFont,
  getMsdfFontFamily,
  onMsdfRegistered,
  MSDF_GLYPH_SIZE,
  SDF_PXRANGE,
  // Static-atlas registration (used by apps that ship pre-baked MSDF atlases
  // generated via msdf-bmfont-xml — see
  // apps/web/scripts/build-bundled-msdf-atlases.ts). Bundled atlases let
  // the canvas paint on first frame instead of waiting for the runtime
  // msdfgen-wasm bake of every cmap codepoint at cold start.
  registerStaticMsdfAtlas,
} from './shapes/text/msdf';

// Dynamic SDF runtime — worker host + prewarm bridge + font builder +
// re-bake observer. Apps/web wires these together at boot in
// sdfPrewarmHost.ts. The worker entry itself is exposed under the
// `./sdfWorker` subpath (see package.json#exports) so Vite can pick it
// up via `new Worker(new URL('@repo/renderer/sdfWorker', import.meta.url),
// { type: 'module' })`.
export { createSdfWorkerHost, SdfWorkerHostDestroyedError } from './shapes/text/sdf/sdfWorkerHost';
export { createSdfWorkerPool, type SdfWorkerPool } from './shapes/text/sdf/sdfWorkerPool';
export { extractAllCodepointsFromFace } from './shapes/text/sdf/eagerCodepointExtractor';
export {
  createSdfPrewarm,
  type SdfPrewarm,
  type ExtractedGlyphsByTypeface,
} from './shapes/text/sdf/sdfPrewarm';
export { buildDynamicBitmapFont } from './shapes/text/sdf/sdfFontBuilder';
export {
  createSdfBitmapFontStore,
  sdfFontKeyForHash,
  type SdfBitmapFontStore,
} from './shapes/text/sdf/sdfBitmapFontStore';
export { calculateActiveFontCap } from './shapes/text/sdf/calculateActiveFontCap';
export { attachSdfReBakeObserver } from './shapes/text/sdf/sdfReBakeObserver';
export { seedStaticAtlasAtlasState } from './shapes/text/sdf/seedStaticAtlasAtlasState';
export { onFontRegistered, getAllRegistered } from './shapes/text/harfbuzzjs/fontRegistry';
export type { RegisteredFont } from './shapes/text/harfbuzzjs/fontRegistry';
// CSS font-family string helper — quotes the family + appends the same
// Inter / sans-serif fallback chain `buildCanvasFontString` uses. Surface
// from the barrel so apps that set fontFamily on DOM elements (PM
// contenteditable, font-picker preview rows) stay in lockstep with the
// renderer's canvas-side measurement and avoid metric drift when a font
// hasn't loaded yet.
export { fontFamilyWithFallback } from './shapes/text/fontString';
// Narrowed export surface — only the font-registry symbols apps/web actually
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
export { attachSubsetLoadObserver } from './shapes/text/fonts/subsetLoadObserver';
export { attachFontLoadObserver } from './shapes/text/fonts/fontLoadObserver';
export { createDocSdfExtractor } from './shapes/text/sdf/createDocSdfExtractor';

/**
 * Eagerly start loading harfbuzzjs. Apps that know they'll render text
 * should call this at workspace mount to overlap module init with font
 * fetches + initial render — without it, harfbuzzjs only initializes
 * inside the first `registerFont`, serializing the two steps.
 */
export { loadHarfBuzz, getHarfBuzz } from './shapes/text/harfbuzzjs/loader';
export { LineShape } from './shapes/LineShape';
export { ArrowShape } from './shapes/ArrowShape';
export { ImageShape } from './shapes/ImageShape';
export { PathShape } from './shapes/PathShape';
export { SliceShape } from './shapes/SliceShape';
export { SectionShape } from './shapes/SectionShape';
