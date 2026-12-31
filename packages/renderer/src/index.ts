// packages/renderer/src/index.ts
export {
  containerLabelAccessoryPlacement,
  CONTAINER_WORKING_INDICATOR_SIZE_PX,
  type ContainerWorkingIndicator,
  type ContainerLabelPresentation,
  type ContainerLabelSource,
} from './rendering/helpers/containerLabelPresentation';
export { nodeUsesComponentAccent } from './rendering/helpers/componentAccent';
// Types
export type {
  CanvasStateProvider,
  SelectionInteractionCompletion,
  DirtyFlags,
  InteractionMode,
  EditingState,
  CanvasBackgroundState,
  TextEditingEntrySelection,
  ProgramDefinitionLookup,
  ProgramDefinitionSource,
  ViewportMotion,
  ViewportUpdate,
} from './types';
export { createCreationPropertiesResolver } from './types';
export {
  hoveredNodeId,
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
  RemoteCollaborator,
  RemoteTextSelection,
  LocalViewState,
  AuthoredScenePreview,
  AuthoredSceneFrame,
  AuthoredDocumentPreview,
  GesturePresence,
  GestureKind,
  NodeComponentOverride,
  KeyedPresence,
} from './core/PresenceProvider';
// Local canvas-preference preview slot.
export { CANVAS_BACKGROUND_GESTURE_SLOT } from './core/PresenceProvider';
export {
  getPreparedTranslationReadout,
  type AuthoredPositionReadout,
} from './core/PreparedTranslationReadout';
export {
  getActiveAuthoredEditProjection,
  subscribeActiveAuthoredEditProjection,
} from './core/AuthoredEditProjection';
export {
  createEffectiveTransformFrame,
  getEffectiveWorldCorners,
  projectAuthoredEditNode,
  resolveEffectiveWorldAffine,
} from './core/effectiveTransform';
// Read-only projection of committed graph + LocalScene overlay.
export { effectiveSceneGraph } from './rendering/helpers/effectiveSceneGraph';
// The shared owner of canvas wheel math.
export {
  wheelToViewport,
  type WheelInput,
} from './interactions/helpers/wheelToViewport';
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

// Render-core engine: the SOLE production renderer (drives @repo/render-core:
// WASM/WebGL in a browser, native Metal over IPC in Tauri). The host injects the
// loaded render-core handle.
export {
  RenderCoreCanvasEngine,
  type EngineWorkTotals,
  type FrameMetricsSink,
  type FrameMetricsSample,
} from './render-core/RenderCoreCanvasEngine';
export type { RenderCoreHost } from './render-core/RenderCoreHost';
export {
  createFrozenSceneResourceSource,
  createRasterByteSource,
  type FrozenSceneFontResourceV1,
  type FrozenSceneImageResourceV1,
  type FrozenSceneResourceSourceV1,
  type SceneFontKeyV1,
} from './render-core/SceneResourceSource';
export {
  collectSceneResources,
  type CollectedSceneResourcesV1,
  type SceneResourceCollectionDiagnosticV1,
  type SceneResourceReferenceV1,
} from './render-core/collectSceneResources';
export type {
  CandidateRasterizerFailureV1,
  CandidateRenderDegradationV1,
  CandidateRenderDiagnosticV1,
  CandidateRendererIdentityV1,
  CandidateRenderReadinessFailureV1,
  CandidateRenderRequiredResourceV1,
  CandidateRenderResourceAcknowledgementV1,
  CandidateRenderRootSelectionV1,
  CandidateRenderSettleBudgetV1,
  CandidateRenderSettleEvidenceV1,
  CanonicalMaterializationForRenderV1,
} from './render-core/candidateRenderContracts';
export {
  preflightSceneRasterizerRequest,
  type PreparedSceneRasterizerRequestV1,
  type PreflightSceneRasterizerResultV1,
  type SceneRasterizerArtifactV1,
  type SceneRasterizerBackgroundV1,
  type SceneRasterizerFailureV1,
  type SceneRasterizerFileArtifactV1,
  type SceneRasterizerFileOutputV1,
  type SceneRasterizerFileResultV1,
  type SceneRasterizerBoundaryFailureV1,
  type SceneRasterizerRequestV1,
  type SceneRasterizerPhaseEventV1,
  type SceneRasterizerResultV1,
  type SceneRasterizerViewportV1,
  type SceneRasterizerSelectionFitV1,
  type SceneRasterizerSelectionFrameV1,
} from './render-core/SceneRasterizer';
export {
  createSceneRasterizer,
  type SceneRasterizerV1,
} from './render-core/createSceneRasterizer';
export type {
  SceneRasterizerApplySnapshotInputV1,
  SceneRasterizerApplySnapshotResultV1,
  SceneRasterizerCaptureV1,
  SceneRasterizerComposeResultV1,
  SceneRasterizerHostFactoryV1,
  SceneRasterizerHostReadinessV1,
  SceneRasterizerHostSessionV1,
  SceneRasterizerOrderedRootExportV1,
  SceneRasterizerPrepareGeometryInputV1,
  SceneRasterizerRegisterResourcesInputV1,
  SceneRasterizerRootBoundsV1,
  SceneRasterizerSettleRenderInputV1,
} from './render-core/candidateRenderHost';
export {
  prepareCandidateRenderGeometryWithMetrics,
  prepareCandidateRenderGeometryReadWithMetrics,
  type CandidateRenderGeometryResultV1,
} from './render-core/candidateRenderGeometry';
export {
  CANDIDATE_RENDER_LIMITS,
  isCandidateDimensionWithinLimits,
  isCandidateOutputBytesWithinLimits,
  isCandidatePixelCountWithinLimits,
  isCandidateRootCountWithinLimits,
  isCandidateResourceBudgetWithinLimits,
  isCandidateScaleWithinLimits,
  isCandidateScaledDimensionWithinLimits,
  isCandidateScaledPixelCountWithinLimits,
  isCandidateWallTimeWithinLimits,
} from './render-core/candidateRenderLimits';
// Raster-export channel (X2 → Phase-7 export layer E). `RenderCoreCanvasEngine
// .getExportChannel()` returns an `ExportChannel`; the host registers it into its
// export seam. `RenderCoreExportExports` is the wasm-export shape the host injects
// via `RenderCoreHost.rasterExport`.
export {
  createRenderCoreExportChannel,
  createStubExportChannel,
  // A host that speaks its OWN transport (the detached native session has its
  // own session-scoped Tauri commands) supplies an `ExportTransport` and builds
  // the channel from it. Publishing the interface without this factory (and
  // without `TransportOutcome`, which a ticket must resolve to) left the seam
  // unusable from outside the package.
  createExportChannel,
  type TransportOutcome,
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
  type NativeGpuMetrics,
  type NativePresentMetrics,
  type PaintBreakdown,
} from './render-core/readback/FrameMetricsSnapshot';
// GPU timing shapes: the web channel produces them, the native host projects its
// Metal measurement onto the same type, and the profiler reads one shape.
export {
  GPU_TIMING_DESCRIPTORS,
  type GpuFrameTiming,
  type GpuTimingDescriptor,
  type GpuTimingMethod,
} from './render-core/gpu';
// Input→paint latency: the interaction layer marks it, the engine resolves it
// against painted pixels, and the profiler summarises it.
export {
  EMPTY_INPUT_LATENCY_READOUT,
  INPUT_GESTURES,
  summariseInputLatency,
  type GestureLatencyReadout,
  type InputGesture,
  type InputLatencyReadout,
  type InputLatencySample,
} from './render-core/latency';
// Per-event interaction cost: what a pointer event did, mostly as counts.
export {
  INTERACTION_OPS,
  NO_INTERACTION_COSTS,
  type InteractionEventCost,
  type InteractionOp,
  type InteractionOpCounts,
} from './interactions/interactionCost';
export { ChromeProducer } from './render-core/chrome/ChromeProducer';
export { SnapGuideStore } from './render-core/chrome/SnapGuideStore';
export type { ViewportSink } from './systems/ViewportManager';

// Layers
export { SystemLayer } from './systems/SystemLayer';
export {
  InteractionLayer,
  BaseInputHandler,
} from './interactions/InteractionLayer';
export { InteractionTaskScope } from './interactions/InteractionTaskScope';

// Systems
export { ViewportManager } from './systems/ViewportManager';
export { CursorManager } from './systems/CursorManager';
export {
  SceneGeometryProjection,
  SceneGeometrySystem,
  LayoutLiveEditSession,
  materializeSceneGeometry,
  projectEditGeometry,
  assertEditGeometryAdmissible,
  type GeometryProjectionDiagnostic,
  type GeometryProjectionOptions,
  type GeometryProjectionResult,
  type GeometryReadView,
  type GeometrySize,
  type GeometryStage,
  type GeometryStageContext,
  type SceneGeometryPlan,
} from './systems/SceneGeometryProjection';
export { observeEditGeometryChanges } from './systems/sceneGeometry/editGeometryInputs';
export {
  SpatialIndexSystem,
  reconcileSpatialIndex,
} from './systems/SpatialIndexSystem';
export { LodSystem } from './systems/LodSystem';

// Handlers
export { NavigationHandler } from './interactions/handlers/NavigationHandler';
export {
  ProgramInteractionHandler,
  PROGRAM_INTERACTION_KEY,
} from './interactions/handlers/ProgramInteractionHandler';
export { CreationHandler } from './interactions/handlers/CreationHandler';
export {
  ClipboardHandler,
  type PastedText,
  type PlaceDesign,
} from './interactions/handlers/ClipboardHandler';
export {
  publishInternalClipboard,
  setInternalClipboard,
  type InternalClipboardItem,
} from './shortcuts/actions';
export { SelectionHandler } from './interactions/handlers/SelectionHandler';
export { KeyboardHandler } from './shortcuts/KeyboardHandler';
export {
  EyedropperHandler,
  type EyedropperSession,
  type EyedropperSample,
} from './interactions/EyedropperHandler';
export { PenCreationHandler } from './interactions/handlers/PenCreationHandler';
export { PencilCreationHandler } from './interactions/handlers/PencilCreationHandler';

export {
  LiveEditSession,
  LiveEditCommitTargetChangedError,
  type LiveEditCancelReason,
  type LiveEditProjection,
  type LiveEditSessionOptions,
} from './interactions/LiveEditSession';
export { SceneLiveEditSession } from './interactions/SceneLiveEditSession';
export {
  StagedPathCreation,
  type StagedPathCreationOptions,
} from './interactions/StagedPathCreation';
export {
  publishedSelectionFlipPatches,
  type PublishedSelectionFlipInput,
} from './interactions/gestures/publishedSelectionFlipPatches';

export { calculateActiveFontCap } from './shapes/text/harfbuzzjs/calculateActiveFontCap';
export {
  onFontRegistered,
  getAllRegistered,
  getRegisteredAllSubsets,
  isBundledFont,
  isCodepointCovered,
} from './shapes/text/harfbuzzjs/fontRegistry';
export type { RegisteredFont } from './shapes/text/harfbuzzjs/fontRegistry';
// CSS font-family string helper: quotes the family + appends the same
// Inter / sans-serif fallback chain `buildCanvasFontString` uses. Surface
// from the barrel so apps that set fontFamily on DOM elements (PM
// contenteditable, font-picker preview rows) stay in lockstep with the
// renderer's canvas-side measurement and avoid metric drift when a font
// hasn't loaded yet.
export { fontFamilyWithFallback } from './shapes/text/fontString';
// Narrowed export surface: only the font-registry symbols the client product actually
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
// at workspace boot: the manifest is host-supplied (Google Fonts subset,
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
 * fetches + initial render, without it, harfbuzzjs only initializes
 * inside the first `registerFont`, serializing the two steps.
 */
export { loadHarfBuzz, getHarfBuzz } from './shapes/text/harfbuzzjs/loader';

export type { RenderCorePresentedScene } from './render-core/RenderCoreHost';

export type {
  AutoLayoutSizingPreview,
  AutoLayoutSizingPreviewPort,
} from './systems/autoLayoutSizingPreview';

export type {
  PendingMove,
  PendingMovePreviewPort,
} from './interactions/PendingMovePreview';

export { createAuthoredLocalScenePublisher } from './core/AuthoredLocalScenePublisher';

export { createAuthoredDocumentPublisher } from './core/AuthoredDocumentPublisher';
export { installCanvasDensityWatcher } from './render-core/canvasDensityWatcher';
export { canvasPixelSize } from './render-core/canvasPixelSize';

export * from './render-core/resource-budget/SharedResourceBudget';
export { projectPlannedEditIntents } from './interactions/projectPlannedEditIntents';

export type { SceneReveal, SceneRevealPort } from './render-core/SceneReveal';
export type {
  BeginDepartureOptions,
  BeginLandingOptions,
  DepartureHandle,
  LandingHandle,
  LandingOutcome,
  LandingPhase,
  LandingPort,
  LandingProgress,
  LandingSource,
} from './core/arrivalStaging/types';
export {
  LANDING_MIN_NODES,
  PASTE_LANDING_LABEL,
} from './core/arrivalStaging/ArrivalStaging';
export {
  resolveBoxLabelPlacementFromCorners,
  projectBoxLabelPlacement,
  boxLabelBounds,
  type ScreenBoxLabelPlacement,
} from './rendering/helpers/boxLabelPlacement';

export type {
  CanvasAnimationCatalog,
  CanvasAnimationClip,
  CanvasAnimationImage,
  CanvasAnimationPrimitive,
  CanvasAnimationSample,
} from './render-core/animations/types';

export type {
  CanvasAnimationInstance,
  CanvasAnimationPlacement,
  CanvasAnimationLease,
  CanvasAnimationPort,
} from './render-core/animations/types';
export { MAX_FRAME_GROWTH_TRACKS } from './render-core/animations/types';
