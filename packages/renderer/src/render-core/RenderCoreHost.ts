import type { TextLayoutMetricsProvider } from '../text-metrics/types';
import type { CameraGesturePreview } from '../interactions/gestures/CameraGesturePreview';
import type { ResourceBudgetPort } from './resource-budget/SharedResourceBudget';
// packages/renderer/src/render-core/RenderCoreHost.ts
import type { RGBA } from '@repo/paint';
import type { FrameMetricsSnapshot } from './readback/FrameMetricsSnapshot';
import type { FrameMetricsCapabilities } from './readback/renderCoreFrameMetrics';
import type { GpuTimingProbe } from './gpu';
import type {
  ExportTransport,
  RenderCoreExportExports,
} from './readback/ExportChannel';
import type {
  TextLayoutMetricsTransport,
  TextLayoutSnapshotTransport,
  TextOutlinesTransport,
} from './readback/TextLayoutMetricsChannel';

/** A far-side receipt that a scene generation was actually shown on screen. */
export type RenderCorePresentedScene = Readonly<{
  hostInstance: string;
  sceneGeneration: string;
}>;

/** A small copy of what the screen shows. */
export interface ScreenStill {
  readonly width: number;
  readonly height: number;
  /** `width * height` unpremultiplied RGBA8888 pixels. */
  readonly pixels: Uint8Array;
}

/**
 * The host boundary between the TS shell (`@repo/renderer`) and a render-core
 * backend. It is the structural subset of the concrete backend
 * `RenderCoreCanvasEngine` drives, declared HERE so the renderer package stays
 * free of the wasm import + the `@repo/render-core` dependency: the web host loads
 * the module and injects a handle that satisfies this shape.
 *
 * Implementations:
 *   - the WASM wrapper (web host, sync and in-process),
 *   - `TauriRenderCoreHost` (IPC to the native RenderHost: per-frame pushes
 *     buffered into one frame commit, value reads answered from a
 *     background-warmed cache).
 *
 * Async tolerance: `applyDeltas` and `samplePixel` may return Promises on an IPC
 * host; every other
 * method is fire-and-forget (void) or sync-or-null by contract. The engine treats a Promise `applyDeltas` as optimistic success for
 * the current frame and routes a LATE negative code into its recovery ladder on
 * the next frame (see `RenderCoreCanvasEngine.applyDeltaWithRecovery`).
 */
export interface RenderCoreHost {
  readonly cameraGesturePreview?: CameraGesturePreview;
  /** Schedule a foreground shell frame asynchronously and return its cancellation. */
  scheduleFrame?(callback: () => void): () => void;
  /** Ordered production quota + derived-cache lifecycle; absent means independent reference limits. */
  resourceBudget?: ResourceBudgetPort;
  /**
   * Resolves once a renderer on another thread holds the newest frame `render`
   * submitted, and so shows it even while this thread is busy. Absent on a
   * host that paints inside `render`.
   */
  awaitSubmittedFrame?(): Promise<unknown>;
  /**
   * Far-side actual on-screen presentation; absent hosts cannot claim this
   * receipt. `covered` says the page hides the canvas until the receipt, so the
   * renderer may keep the unfinished frames of this scene to itself meanwhile.
   */
  awaitPresentedScene?(
    signal: AbortSignal,
    visibility?: 'covered',
  ): Promise<RenderCorePresentedScene | null>;
  /**
   * When canonical layout-snapshot availability can change. An in-process host
   * completes layout inside `render`, which is the default. An IPC host warms a
   * read cache later and publishes availability only when that async reply is
   * stored; treating its frame boundary as readiness creates a false retry.
   */
  readonly textLayoutSnapshotAvailability?: 'render-boundary' | 'async-cache';
  /**
   * GPU timing, where the host can offer it. Absent on a host that cannot
   * measure the GPU at all, which is not the same as a GPU that costs nothing,
   * the distinction this whole metrics surface is built around.
   *
   * The PROBE, not the channel: the engine drains ready samples and reports the
   * start of an animation frame, while beginning and ending the queries stays
   * with the host, which owns the GL context.
   */
  readonly gpuTiming?: GpuTimingProbe;
  /**
   * What this host's frame metrics mean (see {@link FrameMetricsCapabilities}).
   * Optional; absent is read as {@link IN_PROCESS_FRAME_METRICS}, so an existing
   * in-process host needs no change and only a host that measures something
   * different has to say so.
   */
  readonly frameMetrics?: FrameMetricsCapabilities;
  /**
   * Apply a scene delta `ArrayBuffer` (bulk or incremental) to the Rust mirror.
   *
   * Returns the render-core-audit P0 #19 status code: `0` on success, a negative
   * `DeltaError` code (see `deltaApplyStatus.ts`) when the buffer was rejected,
   * or `-9` if the core isn't initialized. An IPC host may return a
   * `Promise<number>` instead (the value arrives after the round-trip);
   * `RenderCoreCanvasEngine` owns the recovery ladder either way: callers of
   * `applyDeltas` never branch on the return value beyond forwarding it.
   */
  applyDeltas(buf: ArrayBuffer): number | Promise<number>;
  /** Retire the camera preview before work for a different scene begins. */
  beginSceneReplacement?(): void;
  /** Push the camera (world x/y + scale, device w/h, dpr) into the core. */
  setViewport(
    x: number,
    y: number,
    scale: number,
    w: number,
    h: number,
    dpr: number,
  ): void;
  /**
   * Recreate the on-screen surface at a new framebuffer size (`width`/`height` in
   * device px), reusing the GL context + every cache. The shell calls this AFTER
   * resizing the canvas backing store on a container resize: `setViewport` alone
   * only updates the cull math, leaving Skia drawing into the init-time-sized
   * target (content stops tracking the canvas). Optional: an older build / test
   * stub omits it, in which case the engine skips the re-wrap (a graceful degrade).
   * A numeric result is 0 on success and nonzero on failure; IPC hosts can return
   * a promise. A failed size remains eligible for a later observer retry.
   */
  resizeSurface?(
    width: number,
    height: number,
  ): void | number | Promise<number>;
  /** DEV-TOOLS: toggle render-core's tile-boundary debug overlay. Optional. */
  setDebugTiles?(on: boolean): void;
  /**
   * Pause (true) or resume program animation. Paused, every program draws its
   * first frame (time 0, no pointer, a stateful fill's first state) and no
   * program wakes the loop. Optional: a host without it always animates.
   */
  setProgramsPaused?(paused: boolean): void;
  /** DEV-TOOLS: toggle render-core's phantom-pixel correctness probe. Optional. */
  setPhantomCheck?(on: boolean): void;
  /**
   * End the frame. Returns 0 = Full, 1 = Partial, -1 = uninit, -2 = background
   * not supplied.
   *
   * In-process, this IS the frame: the core paints within `budgetMs` and reports
   * whether the tile schedule drained, which is what `settleToFull` drives and
   * what re-arms a Partial. An IPC host cannot answer that question (the render
   * thread owns its own timeslicing on the far side) so it treats this as the
   * FRAME BOUNDARY (shipping the frame it buffered) and always reports Full.
   * Consumers that need a drained schedule must therefore be in-process, or ask
   * the far side for one explicitly; `settleToFull` is a no-op on an IPC host by
   * construction, not by accident.
   */
  render(nowMs: number, budgetMs: number): number;
  /** Only synchronous caller-driven hosts expose this. Autonomous hosts own phase cadence. */
  needsAnimationFrame?(): boolean;
  /**
   * The pointer agent-written programs read, in WORLD space; `flags` bit 0 a
   * pointer is over the canvas, bit 1 the primary button is held. Part of the
   * frame: render-core samples it once per logical frame. Optional: a host
   * without it draws pointer-reading programs with no pointer.
   */
  setProgramPointer?(worldX: number, worldY: number, flags: number): void;
  /**
   * Whether a pointer-reading program was on screen at render-core's last
   * logical frame, so a pointer change would repaint something. While false
   * the engine does not wake its loop for a pointer move. An autonomous host
   * may answer from an earlier frame. Optional: absent means never.
   */
  programPointerLive?(): boolean;
  /** Push the per-frame chrome buffer (encoded by `serializeChrome`). Empty clears. */
  setChrome(bytes: Uint8Array): void;
  /** Push the canvas background: page color + dot color (0xRRGGBB) + pattern (0/1). */
  setBackground(bgColor: number, dotColor: number, pattern: number): void;
  /** Set a per-node drag override (interned id, world translation). */
  setModifier(internedId: number, tx: number, ty: number): void;
  /** Define one shared-translation group; membership is sent once per gesture. */
  setModifierGroup?(internedIds: Uint32Array, tx: number, ty: number): void;
  /** Update the active shared group without resending its membership. */
  updateModifierGroup?(tx: number, ty: number): void;
  /**
   * Set a per-node full-box override (interned id, LOCAL box + rotation° +
   * shear° + mirror bit): the resize / rotate / scale gesture in flight.
   * REPLACES the committed local box wholesale: a multi-selection resize shears
   * a member that sits at an angle to the selection box and mirrors it once the
   * drag passes the anchor, so a box without those two fields would preview a
   * rectangle for a parallelogram and no reflection at all.
   */
  setModifierBox(
    internedId: number,
    x: number,
    y: number,
    w: number,
    h: number,
    rotation: number,
    skew: number,
    flipHorizontal: boolean,
  ): void;
  /** Set a per-node corner-radius override (interned id, [tl, tr, br, bl]). */
  setModifierCorner(
    internedId: number,
    r0: number,
    r1: number,
    r2: number,
    r3: number,
  ): void;
  /** Drop all gesture overrides. */
  cleanModifiers(): void;
  /**
   * Register one physical font face under the serializer's logical `familyId`.
   * Font bytes travel on this separate channel rather than in the scene delta;
   * distinct `faceId`s let one logical family retain all unicode subsets.
   */
  registerFont(
    familyId: number,
    faceId: number,
    bytes: Uint8Array,
    opts: {
      weight: number;
      italic: boolean;
      isFallback?: boolean;
      isEmoji?: boolean;
    },
  ): void;
  /**
   * Register an image asset's ENCODED bytes (PNG/JPEG/…) under the serializer's
   * `assetId` (the asset channel: bytes do NOT travel in the scene delta, only
   * the id). The core copies the bytes off the heap and lazily decodes them at
   * first paint; re-registering an id replaces it (stale-asset recovery).
   */
  registerAsset(assetId: number, bytes: Uint8Array): void;
  /**
   * Register one program definition: the registration payload
   * (`encodeProgramDefinition`) carries its wire id, the number the scene
   * delta's program usages name it by. Re-registering an id replaces the
   * definition and repaints its users. Ordered before any delta that uses the
   * id. Optional: a host without it draws no program usage.
   */
  registerProgram?(bytes: Uint8Array): void;
  /** Drop the definition behind `wireId`; its usages then draw nothing. */
  unregisterProgram?(wireId: number): void;
  /** The loaded decoder accepts the optional placement and tint records. */
  readonly supportsAnimationInstanceTransitions?: boolean;
  /** Scene reveals and linked outline instances can share a renderer-timed height. */
  readonly supportsFrameGrowth?: boolean;
  /** The decoder accepts an instance's followed node and tracks its live box. */
  readonly supportsAnimationFollow?: boolean;
  /** Immutable clip definition; ordered before any frame that references it. */
  registerAnimationClip(clipId: number, bytes: Uint8Array): void;
  /**
   * Whether images are being prepared outside the frames this host renders
   * (the browser canvas's preparation worker), so a frame cannot finish them.
   */
  readonly preparingImages?: boolean;
  /**
   * Resolves `true` once every image being prepared outside the frames is
   * ready for the next frame to upload, for a settle that waits for them
   * (`settleToFullApplied`); `false` when they are not coming soon (the host's
   * worker cannot start). A host that prepares within its frames omits it.
   */
  awaitImagePreparation?(): Promise<boolean>;
  /**
   * Register an image asset's already-decoded pixels under the serializer's
   * `assetId`: tightly packed UNPREMULTIPLIED RGBA8888 (`w·h·4` bytes,
   * row-major, top-left origin), which render-core wraps without decoding.
   * The canvas registers encoded bytes (`registerAsset`); this is for a caller
   * that holds pixels already, such as a scene mirror replaying what it
   * recorded.
   */
  registerAssetRgba?(
    assetId: number,
    rgba: Uint8Array,
    width: number,
    height: number,
  ): void;
  /**
   * Read the LAST `render` frame's per-frame metrics + VRAM report (8a.3). The
   * dev-tools profiler sink polls this AFTER each `render`. Optional: the host's
   * `loadRenderCore` provides it; when absent the engine emits no metrics.
   */
  readFrameMetrics?(): FrameMetricsSnapshot;
  /**
   * Synchronous glyph-complete layout snapshot BYTES of a text node BY ITS
   * INTERNED numeric id (the wire the engine decodes via `decodeLayoutSnapshot`).
   * `null` on a cache miss (the node hasn't been laid out by render-core's render
   * pre-pass yet: the first-edit-frame race), at which point the editor
   * caret/selection consumers fall back to in-thread layout THAT frame.
   */
  layoutSnapshot(nodeId: number): Uint8Array | null;
  /**
   * Measure a current encoded TEXT payload synchronously. Hosts must omit this
   * capability rather than answer from an asynchronous layout cache.
   */
  textLayoutMetrics?: TextLayoutMetricsTransport;
  /** Bind off-thread font replay to this exact output's provider and wire namespace. */
  bindTextLayoutMetricsProvider?(
    provider: TextLayoutMetricsProvider,
    readFontIds: () => ReadonlyMap<string, number>,
  ): void;
  /** Glyph/line positions for a current encoded TEXT payload. */
  textLayoutSnapshot?: TextLayoutSnapshotTransport;
  /** Every mark of a current encoded TEXT payload as vector outlines. */
  textOutlines?: TextOutlinesTransport;
  /**
   * EYEDROPPER PIXEL READ-BACK. The RGBA of a single DEVICE pixel at top-left
   * screen-space `(x, y)` on the painted GL/Skia surface. Returns `null` when the
   * read is out-of-bounds / fails / no painted surface. An IPC host may return a
   * `Promise` (the eyedropper awaits it). `x` / `y` are DEVICE pixels.
   */
  samplePixel(x: number, y: number): RGBA | null | Promise<RGBA | null>;
  /** One tightly packed, unpremultiplied RGBA8888 rectangle for the pixel loupe. */
  sampleRegion?(
    x: number,
    y: number,
    width: number,
    height: number,
  ): Uint8Array | null | Promise<Uint8Array | null>;
  /**
   * The settled screen, chrome included, with its longer side reduced to at most
   * `maxSide` device pixels: unpremultiplied RGBA8888, top-left first. `null`
   * before anything was painted or when the read fails. It observes a finished
   * frame and never holds up the ones after it, so the caller drops an answer
   * the canvas has moved on from. Absent on a host that cannot reduce it for free.
   */
  readScreenStill?(maxSide: number): Promise<ScreenStill | null>;
  /** `true` between a context loss and a successful restore (render() no-ops). */
  isContextLost(): boolean;
  /**
   * Release the backend's surface/context and detach its listeners. The shell
   * calls this on unmount so repeated mount/unmount never leaks GPU contexts.
   * Idempotent.
   */
  teardown(): void;
  /**
   * Raster-export exports (`export_node` / `export_status` / `export_take`) the
   * host injects so `RenderCoreCanvasEngine.getExportChannel()` can build an
   * `ExportChannel`. Optional: a host that can't export a node subtree (e.g. an
   * older build) omits it and `getExportChannel()` degrades to `null`.
   */
  rasterExport?: RenderCoreExportExports;
  /** Addressed export transport supplied by an IPC host. */
  exportTransport?: ExportTransport;
}
