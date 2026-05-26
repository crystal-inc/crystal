// packages/renderer/src/index.ts
// Types
export type { CanvasStateProvider, DirtyFlags, InteractionMode, EditingState } from './types';
export type { Disposable, EnginePlugin, EngineContext } from './core/EnginePlugin';
export type {
  PresenceProvider,
  GesturePresence,
  GestureKind,
  NodeTransformOverride,
  KeyedPresence,
} from './core/PresenceProvider';
export type { InputHandler } from './interactions/InteractionLayer';
export type { EngineSystem } from './systems/SystemLayer';

// Core
export { EngineLayer } from './core/EngineLayer';
export { DirtyTracker } from './core/DirtyTracker';

// Engine
export { CanvasEngine } from './CanvasEngine';

// Layers
export { SystemLayer } from './systems/SystemLayer';
export { InteractionLayer, BaseInputHandler } from './interactions/InteractionLayer';
export { RenderingLayer, BaseRenderer } from './rendering/RenderingLayer';

// Systems
export { ViewportManager } from './systems/ViewportManager';
export { CursorManager } from './systems/CursorManager';
export { ComponentSetResizer } from './systems/ComponentSetResizer';
export { AutoLayoutSystem } from './systems/AutoLayoutSystem';
export { TextAutoResizeSystem } from './systems/TextAutoResizeSystem';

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

// Shapes
export { ShapeFactory } from './shapes/ShapeFactory';
export { BaseShape, clearPatternCache } from './shapes/BaseShape';
export { RectShape } from './shapes/RectShape';
export { EllipseShape } from './shapes/EllipseShape';
export { FrameShape } from './shapes/FrameShape';
export { TextShape } from './shapes/text/render/textShape';
// MSDF font registry. Apps/web's bootstrapMsdfFonts loads bundled .fnt assets
// via Assets.load (which auto-registers them as PixiJS BitmapFonts) and
// indexes each (family, weight, italic) triple → bitmapFontFamily here so
// `TextShape.buildSprites` can dispatch per-run to PixiJS's native SDF
// pipeline. Dynamic fonts (everything else) are baked by the SDF worker
// (see ./sdf/*) and land in the same registry.
export {
  registerMsdfFont,
  clearMsdfRegistry,
  hasMsdfFont,
  isStaticMsdfFont,
  getMsdfFontFamily,
  onMsdfRegistered,
  loadMsdfFontFromUrl,
  createStaticStrokePathBridge,
  setStaticStrokePathBridge,
  MSDF_GLYPH_SIZE,
  SDF_PXRANGE,
  type MsdfFontEntry,
  type LoadMsdfFontOptions,
  type StaticStrokePathBridge,
  type CreateStaticStrokePathBridgeOpts,
} from './shapes/text/msdf';

// Stage B SDF runtime — worker host + prewarm bridge + font builder +
// used-glyph scanner + parity-check primitives. Apps/web wires these
// together at boot in sdfPrewarmHost.ts. The worker entry itself is
// exposed under the `./sdfWorker` subpath (see package.json#exports) so
// Vite can pick it up via `new Worker(new URL('@repo/renderer/sdfWorker',
// import.meta.url), { type: 'module' })`.
export { createSdfWorkerHost } from './shapes/text/sdf/sdfWorkerHost';
export {
  createSdfPrewarm,
  type SdfPrewarm,
  type ExtractedGlyphsByTypeface,
} from './shapes/text/sdf/sdfPrewarm';
export { buildDynamicBitmapFont } from './shapes/text/sdf/sdfFontBuilder';
export {
  createSdfBitmapFontStore,
  type SdfBitmapFontStore,
  type SdfFontKey,
} from './shapes/text/sdf/sdfBitmapFontStore';
export { attachSdfReBakeObserver } from './shapes/text/sdf/sdfReBakeObserver';
export { scanUsedGlyphs } from './shapes/text/sdf/usedGlyphScanner';
export { glyphIdsMatch, AUDIT_STRING } from './shapes/text/sdf/glyphIdParityCheck';
export { onFontRegistered } from './shapes/text/canvaskit/fontRegistry';
export type { RegisteredFont } from './shapes/text/canvaskit/fontRegistry';
export type { SdfGenRequest, SdfGenResponse } from './shapes/text/sdf/workerMessages';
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
  type RegisterFontOptions,
} from './shapes/text/canvaskit/fontRegistry';

// Lazy font catalog + loader + document pre-scan. Apps/web composes these
// at workspace boot — the manifest is host-supplied (Google Fonts subset,
// brand library, on-prem mirror), the loader is the lazy fetcher, and the
// scanner extracts every (family, weight, italic) tuple the open doc
// references so they can be warmed in parallel before first render.
export {
  type FontManifest,
  type FontManifestEntry,
  BUILTIN_SAMPLE_MANIFEST,
} from './shapes/text/fonts/manifest';
export {
  createFontLoader,
  type FontLoader,
  type FontLoaderOptions,
  type FontLoadState,
} from './shapes/text/fonts/fontLoader';
export { scanDocFonts, type UsedFont } from './shapes/text/fonts/scanDocFonts';
export {
  loadCachedFonts,
  loadCachedFontBinary,
  persistFont,
  touchFont,
  type CachedFontEntry,
  type FontSource,
} from './shapes/text/fonts/fontPersistence';
export { scanDocCodepoints, fontTupleKey } from './shapes/text/fonts/scanDocCodepoints';
export { attachSubsetLoadObserver } from './shapes/text/fonts/subsetLoadObserver';
export {
  shapeCodepointsToGlyphs,
  type ShapeCodepointsOptions,
} from './shapes/text/canvaskit/shapeCodepointsToGlyphs';
export { createDocSdfExtractor } from './shapes/text/sdf/createDocSdfExtractor';

/**
 * Eagerly start fetching the CanvasKit WASM. Apps that know they'll render
 * text should call this at workspace mount to overlap the ~500ms-2s WASM
 * fetch with font fetches + initial render — without it, CanvasKit only
 * starts loading inside the first `registerFont`, serializing the two
 * downloads.
 */
export { loadCanvasKit as preloadCanvasKit } from './shapes/text/canvaskit/loader';
export { LineShape } from './shapes/LineShape';
export { ArrowShape } from './shapes/ArrowShape';
export { ImageShape } from './shapes/ImageShape';
export { PathShape } from './shapes/PathShape';
export { SliceShape } from './shapes/SliceShape';
export { SectionShape } from './shapes/SectionShape';
