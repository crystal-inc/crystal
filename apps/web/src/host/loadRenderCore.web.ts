import type {
  ResourceBudgetObservation,
  ResourceBudgetPort,
} from '@repo/renderer';
let nextWebResourceGeneration = 0;
/**
 * Web host loader for the Skia/Rust WASM renderer (`@repo/render-core`).
 *
 * The Emscripten glue (`render_core.js`, MODULARIZE=1 + EXPORT_ES6=1) default-exports
 * an async factory: `createModule(): Promise<Module>`. The factory resolves once the
 * runtime is initialized (Rust `fn main` is a no-op, so nothing draws at boot).
 *
 * GL init is JS-side: Rust does NOT create the WebGL2 context. We create the context
 * here, register it with Emscripten's GL manager, make it current, then call the
 * Rust `init_gl(width, height)` which wraps the ALREADY-CURRENT context into a Ganesh
 * Skia surface. `stencil: true` is REQUIRED — the surface is created with 8 stencil
 * bits and init fails without a stencil buffer.
 */
import {
  parseFrameMetrics,
  FRAME_METRICS_BYTES,
  type FrameMetricsSnapshot,
} from '@repo/renderer/render-core/readback/FrameMetricsSnapshot';
import { registerFont as pushFont } from '@repo/renderer/render-core/channels/registerFont';
import {
  startImagePreparation,
  type ImagePreparationModule,
  type ImagePreparationWorker,
} from './image-preparation/imagePreparationClient';
import {
  createRenderCoreTextLayoutMetricsTransport,
  createRenderCoreTextLayoutSnapshotTransport,
  createRenderCoreTextOutlinesTransport,
} from '@repo/renderer/render-core/readback/TextLayoutMetricsChannel';
import {
  createGpuTimingChannel,
  readGpuTimingOptIn,
  type GpuTimingProbe,
} from '@repo/renderer/render-core/gpu';
import type {
  WebRenderCoreHostV1,
  WebRenderCoreLoadCallbacksV1,
} from '@repo/product/platform';

/** Minimal subset of the Emscripten module we touch. */
export interface RenderCoreModule {
  GL: {
    registerContext: (
      ctx: WebGL2RenderingContext,
      attrs: { majorVersion: number; minorVersion?: number },
    ) => number;
    makeContextCurrent: (handle: number) => void;
  };
  ccall: (
    name: string,
    returnType: string | null,
    argTypes: string[],
    args: unknown[],
  ) => number;
  HEAPU8: Uint8Array;
  HEAPF32: Float32Array;
  _malloc: (size: number) => number;
  _free: (ptr: number) => void;
  // Tiling renderer exports.
  /**
   * Returns the render-core-audit P0 #19 status code: `0` on success, `-1`..`-8`
   * a rejected buffer (see `@repo/renderer/render-core/delta/deltaApplyStatus`'s
   * `DELTA_ERROR_CODE` for the mapping — mirrors Rust's `DeltaError::code()`),
   * `-9` if the core isn't initialized.
   */
  _apply_deltas: (ptr: number, len: number) => number;
  _set_viewport: (
    x: number,
    y: number,
    scale: number,
    w: number,
    h: number,
    dpr: number,
  ) => void;
  /**
   * Re-wrap the on-screen Skia surface at a new framebuffer size (device px),
   * reusing the GL context + caches. Called AFTER resizing `canvas.width/height`
   * on a container resize. Returns 0 ok, -1 uninit, 3 surface-wrap failed.
   */
  _claim_resource_budget?: (generation: number) => number;
  _read_resource_budget?: (generation: number) => number;
  _set_resource_budget?: (
    generation: number,
    revision: number,
    capBytes: number,
  ) => number;
  _discard_derived_resources?: (generation: number) => number;
  _resize_surface: (width: number, height: number) => number;
  /** Returns 0 = Full frame, 1 = Partial (timesliced; re-arm rAF to finish). */
  _render: (nowMs: number, budgetMs: number) => number;
  _needs_animation_frame: () => number;
  /**
   * INTERACTION FAST-MODE override (B1). `on != 0` forces fast-mode (the tile
   * raster skips shadows/blur/AA during a gesture); `on == 0` forces it off. The
   * core ALSO self-drives fast-mode from its internal pan/zoom/presence motion
   * detector, so this is OPTIONAL — used only when the shell prefers to pin the
   * flag off its own gesture lifecycle (pointerdown→up).
   */
  _set_fast_mode: (on: number) => void;
  /** Drop the explicit fast-mode override — return to the internal detector. */
  _clear_fast_mode: () => void;
  /** DEV-TOOLS: toggle the tile-boundary debug overlay (`on != 0`). */
  _set_debug_tiles: (on: number) => void;
  /** Absent from a wasm built before program pausing. */
  _set_programs_paused?: (paused: number) => void;
  /** DEV-TOOLS: toggle the phantom-pixel correctness probe (`on != 0`). */
  _set_phantom_check: (on: number) => void;
  _set_modifier: (id: number, tx: number, ty: number) => void;
  _set_modifier_group: (
    ids: number,
    len: number,
    tx: number,
    ty: number,
  ) => void;
  _update_modifier_group: (tx: number, ty: number) => void;
  _set_modifier_box: (
    id: number,
    x: number,
    y: number,
    w: number,
    h: number,
    rotation: number,
    skew: number,
    flipHorizontal: number,
  ) => void;
  _set_modifier_corner: (
    id: number,
    r0: number,
    r1: number,
    r2: number,
    r3: number,
  ) => void;
  _clean_modifiers: () => void;
  // Image asset channel — bytes cross here, not in the scene delta
  // (the serializer emits only the assetId). Register/unregister by interned id.
  _supports_animation_instance_transitions?: () => number;
  _supports_frame_growth?: () => number;
  _supports_animation_follow?: () => number;
  _register_animation_clip: (id: number, ptr: number, len: number) => void;
  _register_asset: (id: number, ptr: number, len: number) => void;
  // Image preparation handed to a worker (`image-preparation/`): the rest of
  // that ABI is typed by `ImagePreparationModule`.
  _raster_prep_finish_here?: () => void;
  // Off-thread-decode twin (the perf fix): raw RGBA8888 pixels (w·h·4 bytes,
  // UNPREMULTIPLIED, row-major) decoded in TS off the render thread — render-core
  // wraps them with NO `from_encoded` decode (`decodeUs` ≈ 0). Same channel id space.
  _register_asset_rgba: (
    id: number,
    ptr: number,
    len: number,
    w: number,
    h: number,
  ) => void;
  _unregister_asset: (id: number) => void;
  // Program channel — a definition's registration payload (its wire id is in
  // the payload); returns a `REGISTER_PROGRAM_*` status. Absent from a module
  // built before programs: that host draws no program usage.
  _register_program?: (ptr: number, len: number) => number;
  _unregister_program?: (id: number) => void;
  // Drains the program store's diagnostics as UTF-8 JSON
  // (`[{"wireId":n,"message":"…"}]`); length read straight after.
  _take_program_diagnostics?: () => number;
  _program_diagnostics_len?: () => number;
  // Program pointer — the WORLD-space pointer programs read (`flags` bit 0
  // present, bit 1 pressed), and whether a pointer-reading program may be on
  // screen. Absent from a module built before them.
  _set_program_pointer?: (
    worldX: number,
    worldY: number,
    flags: number,
  ) => void;
  _program_pointer_maybe_live?: () => number;
  // Font channel — TTF bytes cross here, not in the scene
  // delta (the serializer emits only the per-span `fontId`). The core keys the
  // decoded face on the alias `{id}-{weight}-{style}` (`font_alias`), the SAME
  // alias the wire span resolves to — so a run's face is found only when the
  // push used the serializer's fontId for that `(family, weight, italic)` tuple.
  // `style`: 0 = normal, 1 = italic. `flags` bit 0 = fallback, bit 1 = emoji.
  _register_font: (
    familyId: number,
    faceId: number,
    ptr: number,
    len: number,
    weight: number,
    style: number,
    flags: number,
  ) => void;
  _unregister_font: (id: number, weight: number, style: number) => void;
  /**
   * Re-initialize the core after a WebGL context loss and restore.
   * Drops the dead `RenderState` (releasing the old context's GPU pool) and
   * builds a fresh one over the CURRENTLY-CURRENT (re-acquired) WebGL2 context.
   * Returns 0 on success. The caller must re-bulk-apply the scene afterwards.
   */
  _reinit_gl: (width: number, height: number) => number;
  // PRODUCTION chrome channel (7a) — push a per-frame chrome buffer (marquee,
  // snap lines, selection, hover, labels, cursors). Empty/zero-len push clears.
  _set_chrome: (ptr: number, len: number) => void;
  // PRODUCTION canvas-background channel (9b.5) — push the document's canvas
  // background: page color + dot/grid color (both 24-bit 0xRRGGBB) + pattern
  // (0 = dots, 1 = plain). Stored only; repainted every frame behind content.
  _set_background: (bgColor: number, dotColor: number, pattern: number) => void;
  // Frame-metrics + VRAM read-back (8a.3) — returns a byte pointer to a static
  // FRAME_METRICS_BYTES buffer (the last render frame's FrameMetrics + the
  // current VramReport). Parsed by `parseFrameMetrics`.
  _read_frame_metrics: () => number;
  // Eyedropper pixel read-back (9b.7) — read a w×h device-pixel rect at top-left
  // (x, y) off the painted surface; returns a byte pointer to a static buffer of
  // `_sample_pixels_len` bytes (tightly-packed unpremultiplied RGBA8888).
  _sample_pixels: (x: number, y: number, w: number, h: number) => number;
  _sample_pixels_len: () => number;
  // Text-layout READ-BACK channel (9b.8 / C.2) — the editor caret/selection
  // geometry read these after the flip. `_text_layout_snapshot`
  // returns a byte pointer to a static glyph-complete snapshot buffer of
  // `_text_layout_snapshot_len` bytes; `_measure_label` returns a one-line
  // advance width. A cache miss yields len 0 / a zero pointer.
  _text_layout_snapshot: (id: number) => number;
  _text_layout_snapshot_len: (id: number) => number;
  _measure_label: (ptr: number, len: number, fontSize: number) => number;
  // Current-payload text sizing. Unlike the read-backs above, this takes the
  // payload rather than a node id, so it answers for scene state that has not
  // been rendered — which is the whole point. Returns a byte pointer to a static
  // `_text_layout_metrics_len`-byte record, or 0 when the payload was rejected.
  _text_layout_metrics: (
    ptr: number,
    len: number,
    boxW: number,
    boxH: number,
    revision: number,
  ) => number;
  _text_layout_metrics_len: () => number;
  _text_layout_payload_snapshot: (
    ptr: number,
    len: number,
    boxW: number,
    boxH: number,
    revision: number,
  ) => number;
  _text_layout_payload_snapshot_len: () => number;
  _text_layout_payload_outlines: (
    ptr: number,
    len: number,
    boxW: number,
    boxH: number,
    revision: number,
  ) => number;
  _text_layout_payload_outlines_len: () => number;
  // Addressed, resumable raster-export channel.
  _export_node: (
    id: number,
    scale: number,
    format: number,
    quality: number,
    contentsOnly: number,
    textWorkingBytes: number,
  ) => number;
  _export_selection: (
    idsPtr: number,
    idsLen: number,
    scale: number,
    format: number,
    quality: number,
    contentsOnly: number,
    textWorkingBytes: number,
  ) => number;
  _export_region: (
    viewportX: number,
    viewportY: number,
    scale: number,
    width: number,
    height: number,
    dpr: number,
    background: number,
    textWorkingBytes: number,
  ) => number;
  _export_step: () => number;
  _export_status: (id: number) => number;
  _export_cancel: (id: number) => void;
  _export_take: (id: number) => number;
  _export_take_len: () => number;
  _export_take_geometry: () => number;
  // Vector PDF export (`export_node_pdf`). Emits node `id`'s subtree as
  // a resolution-independent PDF via krilla (no scale/format/quality), stashes the
  // bytes in a static buffer, and returns its pointer; `_export_node_pdf_len`
  // reports that buffer's length (call AFTER — same order contract as `_export_node`).
  // A zero pointer / zero length signals a hard `PdfExportError` (unknown / hidden /
  // degenerate root).
  _export_node_pdf: (id: number, contentsOnly: number) => number;
  _export_node_pdf_begin: (id: number, contentsOnly: number) => number;
  _export_node_pdf_job_status: (id: number) => number;
  _export_node_pdf_take: (id: number) => number;
  _export_node_pdf_cancel: (id: number) => void;
  _export_node_pdf_status: () => number;
  _export_node_pdf_len: () => number;
  _export_node_pdf_report: () => number;
  _export_node_pdf_report_len: () => number;
  /** Embedded lowercase SHA-256 build-input identity (pointer + byte length). */
  _renderer_build_id: () => number;
  _renderer_build_id_len: () => number;
  /** Four signed LE i32s: device left, top, width, height. */
  _node_export_geometry: (
    id: number,
    scale: number,
    contentsOnly: number,
  ) => number;
}

export interface NodeExportGeometry {
  readonly deviceLeft: number;
  readonly deviceTop: number;
  readonly deviceWidth: number;
  readonly deviceHeight: number;
}

/** Why render-core's program store refused or failed a definition. */
export interface ProgramDiagnostic {
  readonly wireId: number;
  readonly message: string;
}

export interface LoadedRenderCore extends WebRenderCoreHostV1 {
  module: RenderCoreModule;
  /** Register one program definition; answers a `REGISTER_PROGRAM_*` status (0 = registered). */
  registerProgram?: (bytes: Uint8Array) => number;
  /**
   * Drain the program store's diagnostics, oldest first; absent from a module
   * built before them. A malformed drain answers none.
   */
  takeProgramDiagnostics?: () => readonly ProgramDiagnostic[];
  /** SHA-256 identity embedded in this exact wasm module at compile time. */
  readonly rendererBuildId: string;
  /** Exact integer device placement shared with the Rust raster export. */
  nodeExportGeometry: (
    id: number,
    scale: number,
    contentsOnly: boolean,
  ) => Readonly<NodeExportGeometry> | null;
  /**
   * The raster-export functions export the
   * `RenderCoreCanvasEngine` builds its `ExportChannel` from (`getExportChannel`).
   * Identical to `module` (which satisfies `RenderCoreExportExports` via
   * `_export_node` / `_export_step` / `_export_take` / `HEAPU8`); exposed under the typed name
   * the engine's `RenderCoreHost.rasterExport` expects.
   */
  rasterExport: RenderCoreModule;
  /**
   * Copy a delta `ArrayBuffer` into the wasm heap and apply it to the Rust
   * scene mirror (bulk or incremental — the header carries the BULK flag).
   * Returns the render-core-audit P0 #19 status code (see `_apply_deltas`'s
   * doc above) — `RenderCoreCanvasEngine` owns the recovery ladder.
   */
  applyDeltas: (buf: ArrayBuffer) => number;
  /** Push the camera into the Rust core. */
  setViewport: (
    x: number,
    y: number,
    scale: number,
    w: number,
    h: number,
    dpr: number,
  ) => void;
  /**
   * Re-wrap the on-screen surface at a new framebuffer size (device px), reusing
   * the GL context + caches. Called after resizing `canvas.width/height` on a
   * container resize so Skia's render target tracks the canvas.
   */
  resizeSurface: (width: number, height: number) => number;
  /** Render one (possibly timesliced) frame. Returns 0 = Full, 1 = Partial. */
  render: (nowMs: number, budgetMs: number) => number;
  needsAnimationFrame: () => boolean;
  /** Set a per-node drag override (interned id, world-space translation). */
  setModifier: (internedId: number, tx: number, ty: number) => void;
  /**
   * Set a per-node full-box override (interned id, LOCAL box + rotation and
   * shear in degrees + mirror bit) for the gesture in flight.
   */
  setModifierBox: (
    internedId: number,
    x: number,
    y: number,
    w: number,
    h: number,
    rotation: number,
    skew: number,
    flipHorizontal: boolean,
  ) => void;
  /**
   * Set a per-node corner-radius override (interned id, `[tl, tr, br, bl]`) —
   * the corner-radius gesture in flight. REPLACES the committed radii.
   */
  setModifierCorner: (
    internedId: number,
    r0: number,
    r1: number,
    r2: number,
    r3: number,
  ) => void;
  /** Drop all drag overrides (after a committed move re-lands via apply_deltas). */
  cleanModifiers: () => void;
  /**
   * INTERACTION FAST-MODE override (B1). Force fast-mode on (`true`) / off
   * (`false`) — the tile raster skips shadows/blur/AA while on, restoring full
   * fidelity on the settle re-bake. The core self-drives fast-mode from pan/zoom/
   * presence motion too, so this is OPTIONAL: call it only to pin the flag off the
   * shell's own gesture lifecycle. `clearFastMode` returns to the internal detector.
   */
  setFastMode: (on: boolean) => void;
  /** Drop the explicit fast-mode override — return to the internal motion detector. */
  clearFastMode: () => void;
  /** DEV-TOOLS: toggle the render-core tile-boundary debug overlay. */
  setDebugTiles: (on: boolean) => void;
  setProgramsPaused: (paused: boolean) => void;
  /** DEV-TOOLS: toggle the render-core phantom-pixel correctness probe. */
  setPhantomCheck: (on: boolean) => void;
  /**
   * Register an image asset's ENCODED bytes (PNG/JPEG/…) under `assetId` — the
   * separate asset channel (image bytes do NOT travel in the scene delta; the
   * serializer emits only the assetId). The core copies the bytes off the heap
   * and lazily decodes them at first paint. Re-registering an id replaces it.
   */
  registerAnimationClip: (clipId: number, bytes: Uint8Array) => void;
  registerAsset: (assetId: number, bytes: Uint8Array) => void;
  /**
   * Register an image asset's ALREADY-DECODED raw RGBA8888 pixels under `assetId`
   * — the OFF-THREAD-DECODE web fast path that kills the C.5 render-thread
   * `from_encoded` stall. The shell decodes the encoded image OFF the render
   * thread (`createImageBitmap`) and passes the tightly-packed UNPREMULTIPLIED
   * RGBA (`width·height·4` bytes, row-major, top-left origin); render-core wraps
   * them with NO decode (`decodeUs` ≈ 0). A re-register replaces the asset.
   */
  registerAssetRgba: (
    assetId: number,
    rgba: Uint8Array,
    width: number,
    height: number,
  ) => void;
  /** Drop a registered image asset (nodes referencing it show a placeholder). */
  unregisterAsset: (assetId: number) => void;
  /**
   * Register a font face's TTF bytes under the serializer's `fontId` (Task
   * 9b.6) — the separate font channel (bytes do NOT travel in the scene delta;
   * the serializer emits only the per-span fontId). The core keys the decoded
   * face on `{fontId}-{weight}-{style}` so a run carrying `fontId` resolves to
   * this face. `style`: 0 = normal, 1 = italic. Re-registering replaces + dirties
   * every tile of every text node using the family (stale-fallback recovery).
   */
  registerFont: (
    familyId: number,
    faceId: number,
    bytes: Uint8Array,
    opts: {
      weight: number;
      italic: boolean;
      isFallback?: boolean;
      isEmoji?: boolean;
    },
  ) => void;
  /** Drop a registered font face (a re-register replaces; this is API symmetry). */
  unregisterFont: (fontId: number, weight: number, italic: boolean) => void;
  /**
   * Push a per-frame chrome buffer (encoded by `serializeChrome`) over the
   * production chrome channel. An empty buffer (len 0) clears all chrome.
   */
  setChrome: (bytes: Uint8Array) => void;
  /**
   * Push the document's canvas background (9b.5): page color + dot/grid color
   * (both 24-bit 0xRRGGBB, the engine's `cssToRgb24` output) + pattern (0 = dots,
   * 1 = plain). Stored only; repainted every frame BEHIND content.
   */
  setBackground: (bgColor: number, dotColor: number, pattern: number) => void;
  /**
   * Read the LAST `render` frame's per-frame metrics + the current VRAM report
   * (8a.3). Poll this AFTER `render`. Robust to ALLOW_MEMORY_GROWTH — it parses
   * a fresh `DataView` over the live heap each call.
   */
  readFrameMetrics: () => FrameMetricsSnapshot;
  /**
   * EYEDROPPER PIXEL READ-BACK (9b.7). The RGBA (0–1 channels) of a single
   * DEVICE pixel at top-left screen-space `(x, y)` off the painted GL/Skia
   * surface — the only renderer→TS pixel channel besides the text snapshots.
   * Skia returns top-left-origin pixels (it flips the GL bottom-left framebuffer
   * internally), so `(x, y)` is the SAME screen space the content was painted in.
   * Returns `null` on an out-of-bounds / failed read. Used by the eyedropper for
   * color-picking from render-core.
   */
  sampleRegion: (
    x: number,
    y: number,
    width: number,
    height: number,
  ) => Uint8Array | null;
  samplePixel: (
    x: number,
    y: number,
  ) => { r: number; g: number; b: number; a: number } | null;
  /**
   * Host-owned glyph-complete layout snapshot bytes of a text node
   * BY ITS INTERNED numeric id — the wire the engine decodes via
   * `decodeLayoutSnapshot` for the editor caret/selection geometry. A COPY off
   * the live heap; `null` on a cache miss (len 0 / zero pointer).
   */
  layoutSnapshot: (nodeId: number) => Uint8Array | null;
  /**
   * Measure an encoded TEXT delta section
   * against a box, in this call, with nothing rendered. The payload travels IN,
   * so unlike `layoutSnapshot` it can answer for scene state the
   * renderer has never painted, which is what lets a text box be correct on the
   * frame the edit lands rather than the one after it.
   */
  textLayoutMetrics: (
    document: Uint8Array,
    boxWidth: number,
    boxHeight: number,
    revision: number,
  ) => Uint8Array | null;
  /**
   * FULL-FRAME READ-BACK (9c.1 shadow-SSIM harness). Read the ENTIRE painted
   * surface — a `width × height` device-pixel rect at top-left (0, 0) — off the
   * Skia/GL surface as tightly-packed RGBA8888 (top-left origin; Skia auto-flips
   * the bottom-left GL framebuffer, the same property the 9b.7 eyedropper proved).
   * Reuses the SAME `sample_pixels` export `samplePixel` uses (its bounds-guard
   * allows `x + w == surface_w`, so a full-frame rect is valid). Returns a COPY
   * of the bytes (sliced off the live heap) + the dims, or `null` on a failed read
   * (uninitialized / context lost). The verification harness diffs this against
   * an approved golden via SSIM. Never used in production.
   */
  sampleFrame: (
    width: number,
    height: number,
  ) => { data: Uint8ClampedArray; width: number; height: number } | null;
  /**
   * `true` between a `webglcontextlost` event and a successful restore. While
   * lost, the WebGL2 context is dead: `render()` would silently no-op (NOT
   * throw) and the canvas is black. The rAF loop owner MUST check this and SKIP
   * `render()` (don't spin no-ops) until the restore handler clears it.
   */
  isContextLost: () => boolean;
  /**
   * Release the WebGL context + the Rust `RenderState` and detach the
   * context-loss listeners. The React unmount calls this so repeated
   * mount/unmount (StrictMode double-mount, page navigation) never leaks contexts
   * toward the ~16-per-page browser cap. Idempotent.
   */
  teardown: () => void;
  /**
   * GPU TIMING (T5). The half of the frame that ends at `flush_and_submit()` and
   * has never been measured: this host brackets its `render()` call with a
   * `EXT_disjoint_timer_query_webgl2` timer query where the browser exposes one,
   * and with a submit-return → loop-entry BOUND where it does not.
   *
   * A profiler PULLS from it — `takeFrameTiming()` yields finished samples, each
   * carrying the id of the frame it belongs to (a timer query answers a frame or
   * two late) and its own `kind`, `'measured'` or `'bound'`. It is OFF unless
   * this tab opted in (`?crystal.gpuTiming=1`) or something calls `setEnabled(true)`:
   * timer queries can serialise the driver pipeline, which is the thing being
   * measured, and `state()` reports whether they are active so the overlay can
   * say so.
   *
   * The frame loop is not ours, so `noteLoopEntry(nowMs)` is the one thing a
   * caller must report for the fallback to be tight — see its doc comment.
   */
  gpuTiming: GpuTimingProbe;
}

/**
 * Callbacks the loader fires around a WebGL context-loss/restore cycle. The
 * loader owns the GL re-acquire + `reinit_gl`; the CALLER owns the scene
 * re-upload (it holds the serializer / doc) — so on restore the loader calls
 * `onContextRestored`, and the caller must re-bulk-apply the scene, re-push the
 * viewport/chrome, re-register fonts+assets, and render one frame.
 */
/**
 * This tab's query string, or `null` where there is no `location` to read
 * (a worker, a test). Only the GPU-timing opt-in consults it.
 */
function readLocationSearch(): string | null {
  try {
    return typeof location === 'undefined' ? null : location.search;
  } catch {
    return null;
  }
}

/**
 * This tab's `sessionStorage`, or `null` where touching it throws — a
 * sandboxed iframe raises `SecurityError` on the PROPERTY access, before any
 * method the opt-in reader could guard.
 */
function readSessionStorage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

/**
 * The program-definition channel over `module`'s exports, or nothing when the
 * module predates programs (its host then draws no program usage).
 */
function programChannel(
  module: RenderCoreModule,
): Pick<
  LoadedRenderCore,
  'registerProgram' | 'unregisterProgram' | 'takeProgramDiagnostics'
> {
  const register = module._register_program;
  const unregister = module._unregister_program;
  if (typeof register !== 'function' || typeof unregister !== 'function')
    return {};
  const take = module._take_program_diagnostics;
  const takeLen = module._program_diagnostics_len;
  return {
    registerProgram: (bytes) => {
      // Same heap dance as registerAsset: the core decodes and copies the
      // definition before returning, so freeing here is safe.
      const ptr = module._malloc(bytes.length);
      try {
        module.HEAPU8.set(bytes, ptr);
        return register.call(module, ptr, bytes.length);
      } finally {
        module._free(ptr);
      }
    },
    unregisterProgram: (wireId) => unregister.call(module, wireId),
    ...(typeof take === 'function' && typeof takeLen === 'function'
      ? {
          takeProgramDiagnostics: () => {
            const ptr = take.call(module);
            if (ptr === 0) return [];
            const len = takeLen.call(module);
            return parseProgramDiagnostics(
              new TextDecoder().decode(module.HEAPU8.slice(ptr, ptr + len)),
            );
          },
        }
      : {}),
  };
}

/** `[{"wireId":n,"message":"…"}]`, keeping only well-formed entries. */
function parseProgramDiagnostics(json: string): readonly ProgramDiagnostic[] {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    if (typeof entry !== 'object' || entry === null) return [];
    const { wireId, message } = entry as Record<string, unknown>;
    return Number.isInteger(wireId) && typeof message === 'string'
      ? [Object.freeze({ wireId: wireId as number, message })]
      : [];
  });
}

/**
 * The program-pointer channel over `module`'s exports, or nothing when the
 * module predates it (pointer-reading programs then see no pointer, and a
 * pointer move never wakes the loop).
 */
function programPointerChannel(
  module: RenderCoreModule,
): Pick<LoadedRenderCore, 'setProgramPointer' | 'programPointerLive'> {
  const set = module._set_program_pointer;
  const live = module._program_pointer_maybe_live;
  if (typeof set !== 'function' || typeof live !== 'function') return {};
  return {
    setProgramPointer: (worldX, worldY, flags) =>
      set.call(module, worldX, worldY, flags),
    programPointerLive: () => live.call(module) !== 0,
  };
}

export interface LoadRenderCoreOptions {
  /**
   * Start the worker the canvas hands its image preparation to. Only the
   * editor's canvas has one; a renderer without it prepares images inline.
   */
  readonly imagePreparationWorker?: () => ImagePreparationWorker;
}

/**
 * Load the WASM module, bind it to `canvas`'s WebGL2 context, and run `init_gl`.
 * Throws if the GL context can't be acquired or if `init_gl` returns non-zero.
 */
export async function loadRenderCore(
  canvas: HTMLCanvasElement,
  callbacks: WebRenderCoreLoadCallbacksV1 = {},
  options: LoadRenderCoreOptions = {},
): Promise<LoadedRenderCore> {
  const createModule = (await import('@repo/render-core/dist/render_core.js'))
    .default as unknown as (
    arg?: Record<string, unknown>,
  ) => Promise<RenderCoreModule>;

  const module = await createModule();
  if (typeof module._needs_animation_frame !== 'function')
    throw new Error('Render-core missing needs_animation_frame export');
  if (typeof module._register_animation_clip !== 'function')
    throw new Error(
      'Missing render-core animation resource ABI; reload a consistent bundle',
    );
  const buildIdPtr = module._renderer_build_id();
  const buildIdLen = module._renderer_build_id_len();
  let rendererBuildId = '';
  try {
    if (
      buildIdPtr <= 0 ||
      buildIdLen !== 64 ||
      buildIdPtr + buildIdLen > module.HEAPU8.length
    ) {
      throw new Error('invalid build identity bounds');
    }
    const bytes = module.HEAPU8.slice(buildIdPtr, buildIdPtr + buildIdLen);
    rendererBuildId = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('Invalid render-core build identity.');
  }
  if (!/^[a-f0-9]{64}$/.test(rendererBuildId)) {
    throw new Error('Invalid render-core build identity.');
  }

  const GL_ATTRS: WebGLContextAttributes = {
    stencil: true, // REQUIRED — Ganesh surface uses 8 stencil bits.
    antialias: false,
    alpha: false,
    depth: false,
    preserveDrawingBuffer: false,
  };

  interface OwnedContext {
    readonly context: WebGL2RenderingContext;
    released: boolean;
  }
  const ownedContexts: OwnedContext[] = [];
  const ownedContextByIdentity = new WeakMap<
    WebGL2RenderingContext,
    OwnedContext
  >();
  const listenerCleanups: Array<() => void> = [];
  let disposed = false;
  let resourceContextEpoch = 1;
  let resourceVisible = true;
  let claimedResourceEpoch = 0;
  const resourceGeneration = ++nextWebResourceGeneration;

  const releaseContext = (owned: OwnedContext): void => {
    if (owned.released) return;
    owned.released = true;
    try {
      owned.context.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // Best-effort release: cleanup must continue through every owned context.
    }
  };

  const cleanup = (): void => {
    if (disposed) return;
    disposed = true;
    for (let index = listenerCleanups.length - 1; index >= 0; index -= 1) {
      try {
        listenerCleanups[index]!();
      } catch {
        // Best-effort listener cleanup; continue releasing remaining ownership.
      }
    }
    for (const owned of ownedContexts) releaseContext(owned);
  };

  /**
   * Acquire a WebGL2 context from `canvas`, register it with Emscripten's GL
   * manager, make it current, and run the Rust GL init. `fn` is `'init_gl'` for
   * the first boot or `'reinit_gl'` after a context loss (the latter drops the
   * dead `RenderState` first). Throws on a missing context or non-zero init code.
   */
  const acquireAndInit = (
    fn: 'init_gl' | 'reinit_gl',
  ): WebGL2RenderingContext => {
    const ctx = canvas.getContext('webgl2', GL_ATTRS);
    if (!ctx) {
      throw new Error('Failed to acquire a WebGL2 context (stencil required).');
    }
    let owned = ownedContextByIdentity.get(ctx);
    if (!owned) {
      owned = { context: ctx, released: false };
      ownedContextByIdentity.set(ctx, owned);
      ownedContexts.push(owned);
    }
    try {
      const handle = module.GL.registerContext(ctx, { majorVersion: 2 });
      if (!Number.isFinite(handle) || handle <= 0) {
        throw new Error(
          `GL.registerContext returned invalid handle ${handle}.`,
        );
      }
      module.GL.makeContextCurrent(handle);
      const rc = module.ccall(
        fn,
        'number',
        ['number', 'number'],
        [canvas.width, canvas.height],
      );
      if (rc !== 0) {
        throw new Error(`${fn} returned ${rc} (expected 0).`);
      }
      return ctx;
    } catch (error) {
      releaseContext(owned);
      throw error;
    }
  };

  let glContext: WebGL2RenderingContext;
  try {
    glContext = acquireAndInit('init_gl');
  } catch (error) {
    cleanup();
    throw error;
  }
  let contextLost = false;

  // The canvas's images are decoded and resampled on a worker running this
  // module's own preparation code, so its main thread does neither while the
  // worker lives.
  const imagePreparation =
    options.imagePreparationWorker &&
    typeof module._raster_prep_finish_here === 'function'
      ? startImagePreparation(
          module as unknown as ImagePreparationModule,
          options.imagePreparationWorker,
        )
      : null;

  /**
   * GPU timing over the live context (T5). Created disabled unless this TAB
   * opted in — `sessionStorage`, deliberately, so a switch that costs the frame
   * something cannot outlive the tab that flipped it. It follows the context
   * across a loss/restore cycle: queries belong to the context that created
   * them, so the restore path hands it the fresh one and everything in flight
   * over the dead one is dropped.
   */
  const gpuTiming = createGpuTimingChannel({
    gl: glContext,
    enabled: readGpuTimingOptIn(readLocationSearch(), readSessionStorage()),
  });

  /**
   * WebGL context-loss handler. `preventDefault()` is mandatory —
   * without it the browser will NOT fire `webglcontextrestored`. We mark the
   * core lost (the rAF loop owner skips `render()` while lost — no no-op spins)
   * and notify the caller to pause.
   */
  const onContextLost = (e: Event): void => {
    e.preventDefault();
    contextLost = true;
    gpuTiming.setContext(null);
    callbacks.onContextLost?.();
  };

  /**
   * WebGL context-restored handler. The old `glContext` is dead — re-acquire a
   * fresh one + re-init the Rust core (drops the dead `RenderState`, builds a
   * fresh one). On success the caller's `onContextRestored` re-bulk-applies the
   * whole scene (the fresh core has empty pools). A failed re-init reports
   * `false` so the caller can surface the error.
   *
   * NOTE: Emscripten's GL manager may log a burst of `INVALID_OPERATION: delete:
   * object does not belong to this context` warnings here as it tears down the
   * DEAD context's tracked GL objects against the NEW context. They are benign —
   * the fresh context renders correctly (the `reinit_gl` rc-guard + the
   * subsequent re-apply prove it).
   */
  const onContextRestored = (): void => {
    if (disposed) return;
    let reinitOk = false;
    try {
      glContext = acquireAndInit('reinit_gl');
      reinitOk = true;
      resourceContextEpoch++;
    } catch {
      reinitOk = false;
    }
    gpuTiming.setContext(reinitOk ? glContext : null);
    contextLost = false;
    callbacks.onContextRestored?.(reinitOk);
  };

  /**
   * Tab-backgrounding and bfcache recovery. A backgrounded or
   * discarded tab is exactly when a mobile GPU kills the context — and the
   * browser may NOT have fired `webglcontextlost` for a silent kill. On return
   * to visibility (or a `pageshow` from bfcache), if the live context reports
   * lost, drive the restore path explicitly.
   */
  const onVisibilityOrShow = (): void => {
    if (disposed || contextLost) return;
    if (glContext.isContextLost()) {
      contextLost = true;
      callbacks.onContextLost?.();
      onContextRestored();
    }
  };

  const installListener = (
    target: EventTarget,
    type: string,
    listener: EventListener,
  ): void => {
    target.addEventListener(type, listener, false);
    listenerCleanups.push(() =>
      target.removeEventListener(type, listener, false),
    );
  };

  try {
    installListener(canvas, 'webglcontextlost', onContextLost);
    installListener(canvas, 'webglcontextrestored', onContextRestored);
    installListener(document, 'visibilitychange', onVisibilityOrShow);
    installListener(window, 'pageshow', onVisibilityOrShow);
  } catch (error) {
    cleanup();
    throw error;
  }

  const readResourceSnapshot = (ptr: number): ResourceBudgetObservation => {
    if (
      disposed ||
      contextLost ||
      ptr <= 0 ||
      ptr + 13 * 8 > module.HEAPU8.length
    )
      throw new Error('Canvas resource owner unavailable');
    const view = new DataView(
      module.HEAPU8.buffer,
      module.HEAPU8.byteOffset + ptr,
      13 * 8,
    );
    const values = Array.from({ length: 13 }, (_, index) =>
      view.getFloat64(index * 8, true),
    );
    if (values.some((value) => !Number.isSafeInteger(value) || value < 0))
      throw new Error('Invalid resource observation');
    return {
      hostInstance: `web-canvas-${resourceGeneration}:${resourceContextEpoch}`,
      revision: values[11]!,
      referenceTargetBytes: values[0]!,
      configuredTargetBytes: values[1]!,
      cacheLimitBytes: values[2]!,
      tilePoolBytes: values[3]!,
      cpuDecodedLimitBytes: values[4]!,
      retainedTextLimitBytes: values[5]!,
      contextBudgetedBytes: values[6]!,
      contextPurgeableBytes: values[7]!,
      externalEffectBytes: values[8]!,
      cpuEncodedBytesEstimate: values[9]!,
      cpuRgbaBytesEstimate: values[10]!,
      representableMinimumBytes: values[12]!,
      deviceResidentBytes: null,
      pinnedBytes: null,
      inFlightBytes: null,
      reclaimedBytes: null,
      gpuCompleted: null,
      auxiliaryDomains: [
        { domain: 'document-cpu', sharing: 'independent', observedBytes: null },
        {
          domain: 'clipboard-cpu',
          sharing: 'independent',
          observedBytes: null,
        },
        { domain: 'drawable-gpu', sharing: 'independent', observedBytes: null },
        {
          domain: 'export-pinned-gpu',
          sharing: 'context-subset',
          observedBytes: null,
        },
      ],
    };
  };
  const requireResourceOwner = (claimed: boolean): void => {
    if (
      disposed ||
      contextLost ||
      (claimed && claimedResourceEpoch !== resourceContextEpoch)
    )
      throw new Error('Canvas resource owner unavailable');
  };
  const resourceBudget: ResourceBudgetPort | undefined =
    module._claim_resource_budget &&
    module._read_resource_budget &&
    module._set_resource_budget &&
    module._discard_derived_resources
      ? {
          setVisible(visible) {
            resourceVisible = visible;
          },
          async read() {
            requireResourceOwner(false);
            if (claimedResourceEpoch !== resourceContextEpoch) {
              const snapshot = readResourceSnapshot(
                module._claim_resource_budget!(resourceGeneration),
              );
              claimedResourceEpoch = resourceContextEpoch;
              return snapshot;
            }
            return readResourceSnapshot(
              module._read_resource_budget!(resourceGeneration),
            );
          },
          async apply(intent) {
            requireResourceOwner(true);
            if (
              !Number.isSafeInteger(intent.targetBytes) ||
              intent.targetBytes <= 0 ||
              !Number.isSafeInteger(intent.revision) ||
              intent.revision <= 0
            )
              throw new Error('Invalid resource quota');
            const snapshot = readResourceSnapshot(
              module._set_resource_budget!(
                resourceGeneration,
                intent.revision,
                intent.targetBytes,
              ),
            );
            if (
              snapshot.revision !== intent.revision ||
              snapshot.configuredTargetBytes !== intent.targetBytes
            )
              throw new Error('Stale resource quota');
            return {
              revision: snapshot.revision,
              hostInstance: snapshot.hostInstance,
              observation: snapshot,
            };
          },
          async discardDerived() {
            requireResourceOwner(true);
            if (!resourceVisible)
              readResourceSnapshot(
                module._discard_derived_resources!(resourceGeneration),
              );
          },
        }
      : undefined;

  const teardown = (): void => {
    imagePreparation?.dispose();
    gpuTiming.dispose();
    cleanup();
  };

  return {
    module,
    rendererBuildId,
    get preparesImagesOffThread() {
      return imagePreparation?.active ?? false;
    },
    ...(imagePreparation && {
      finishImagePreparation: () => module._raster_prep_finish_here!(),
    }),
    nodeExportGeometry: (id, scale, contentsOnly) => {
      const ptr = module._node_export_geometry(id, scale, contentsOnly ? 1 : 0);
      if (ptr <= 0 || ptr + 16 > module.HEAPU8.length) return null;
      // The wasm static is overwritten by the next ABI call and memory growth
      // can detach the live heap, so copy all 16 bytes before decoding.
      const view = new DataView(module.HEAPU8.slice(ptr, ptr + 16).buffer);
      const deviceLeft = view.getInt32(0, true);
      const deviceTop = view.getInt32(4, true);
      const deviceWidth = view.getInt32(8, true);
      const deviceHeight = view.getInt32(12, true);
      if (deviceWidth <= 0 || deviceHeight <= 0) return null;
      return Object.freeze({
        deviceLeft,
        deviceTop,
        deviceWidth,
        deviceHeight,
      });
    },
    // The raster-export exports the engine builds its `ExportChannel` from (X2).
    // `module` satisfies `RenderCoreExportExports` structurally (`_export_node` /
    // `_export_step` / `_export_take` / `HEAPU8`) — same object, different typed name.
    rasterExport: module,
    resourceBudget,
    isContextLost: () => contextLost,
    teardown,
    gpuTiming,
    applyDeltas: (buf: ArrayBuffer) => {
      const bytes = new Uint8Array(buf);
      const ptr = module._malloc(bytes.length);
      module.HEAPU8.set(bytes, ptr);
      const status = module._apply_deltas(ptr, bytes.length);
      module._free(ptr);
      return status;
    },
    setViewport: (x, y, scale, w, h, dpr) =>
      module._set_viewport(x, y, scale, w, h, dpr),
    resizeSurface: (width, height) => module._resize_surface(width, height),
    needsAnimationFrame: () =>
      !contextLost && resourceVisible && module._needs_animation_frame() !== 0,
    render: (nowMs, budgetMs) => {
      if (!resourceVisible) return 0;
      // The GPU-timing bracket sits HERE and nowhere else: everything the GPU
      // is asked to do for this frame is issued inside `_render`, which ends at
      // `flush_and_submit()`. Disabled, both calls return after one boolean
      // test. `finally` so a throwing render still closes the query — an open
      // TIME_ELAPSED target would reject every later frame's `beginQuery`.
      gpuTiming.beginFrame();
      try {
        const outcome = module._render(nowMs, budgetMs);
        imagePreparation?.pump();
        return outcome;
      } finally {
        gpuTiming.endFrame();
      }
    },
    setModifier: (internedId, tx, ty) =>
      module._set_modifier(internedId, tx, ty),
    setModifierGroup: (internedIds, tx, ty) => {
      const bytes = new Uint8Array(
        internedIds.buffer,
        internedIds.byteOffset,
        internedIds.byteLength,
      );
      const ptr = module._malloc(bytes.length);
      module.HEAPU8.set(bytes, ptr);
      module._set_modifier_group(ptr, internedIds.length, tx, ty);
      module._free(ptr);
    },
    updateModifierGroup: (tx, ty) => module._update_modifier_group(tx, ty),
    setModifierBox: (internedId, x, y, w, h, rotation, skew, flipHorizontal) =>
      module._set_modifier_box(
        internedId,
        x,
        y,
        w,
        h,
        rotation,
        skew,
        flipHorizontal ? 1 : 0,
      ),
    setModifierCorner: (internedId, r0, r1, r2, r3) =>
      module._set_modifier_corner(internedId, r0, r1, r2, r3),
    cleanModifiers: () => module._clean_modifiers(),
    setFastMode: (on: boolean) => module._set_fast_mode(on ? 1 : 0),
    clearFastMode: () => module._clear_fast_mode(),
    setDebugTiles: (on: boolean) => module._set_debug_tiles(on ? 1 : 0),
    setProgramsPaused: (paused: boolean) =>
      module._set_programs_paused?.(paused ? 1 : 0),
    setPhantomCheck: (on: boolean) => module._set_phantom_check(on ? 1 : 0),
    supportsFrameGrowth: module._supports_frame_growth?.() === 1,
    supportsAnimationFollow: module._supports_animation_follow?.() === 1,
    supportsAnimationInstanceTransitions:
      module._supports_animation_instance_transitions?.() === 1,
    registerAnimationClip: (clipId, bytes) => {
      const ptr = module._malloc(bytes.length);
      try {
        module.HEAPU8.set(bytes, ptr);
        module._register_animation_clip(clipId, ptr, bytes.length);
      } finally {
        module._free(ptr);
      }
    },
    registerAsset: (assetId, bytes) => {
      // Same heap dance as applyDeltas: malloc → HEAPU8.set → register → free
      // (the core copies the bytes into its own store, so freeing here is safe).
      const ptr = module._malloc(bytes.length);
      module.HEAPU8.set(bytes, ptr);
      module._register_asset(assetId, ptr, bytes.length);
      module._free(ptr);
    },
    registerAssetRgba: (assetId, rgba, width, height) => {
      // OFF-THREAD-DECODE web fast path: the shell decoded the image off the
      // render thread (`createImageBitmap`) and hands raw UNPREMULTIPLIED RGBA
      // (w·h·4 bytes) — render-core wraps them with NO `from_encoded` decode
      // (`decodeUs` ≈ 0). Same heap dance: malloc → HEAPU8.set → register → free.
      const ptr = module._malloc(rgba.length);
      module.HEAPU8.set(rgba, ptr);
      module._register_asset_rgba(assetId, ptr, rgba.length, width, height);
      module._free(ptr);
    },
    unregisterAsset: (assetId) => module._unregister_asset(assetId),
    ...programChannel(module),
    ...programPointerChannel(module),
    registerFont: (familyId, faceId, bytes, opts) =>
      pushFont(module, familyId, faceId, bytes, opts),
    unregisterFont: (fontId, weight, italic) =>
      module._unregister_font(fontId, weight, italic ? 1 : 0),
    setChrome: (bytes: Uint8Array) => {
      // Same heap dance as applyDeltas: malloc → HEAPU8.set → set_chrome → free
      // (the core copies the decoded chrome off the heap, so freeing is safe).
      // A zero-length push still calls through so the core clears its chrome.
      const ptr = module._malloc(Math.max(bytes.length, 1));
      module.HEAPU8.set(bytes, ptr);
      module._set_chrome(ptr, bytes.length);
      module._free(ptr);
    },
    setBackground: (bgColor: number, dotColor: number, pattern: number) =>
      module._set_background(bgColor >>> 0, dotColor >>> 0, pattern >>> 0),
    readFrameMetrics: () => {
      const ptr = module._read_frame_metrics();
      // Copy the FRAME_METRICS_BYTES off the live heap into a standalone buffer
      // before parsing — HEAPU8.buffer can detach/grow on a later wasm call, and
      // the static return buffer is overwritten by the next read_frame_metrics.
      const bytes = module.HEAPU8.slice(ptr, ptr + FRAME_METRICS_BYTES);
      return parseFrameMetrics(bytes.buffer);
    },
    sampleRegion: (x: number, y: number, width: number, height: number) => {
      if (width <= 0 || height <= 0) return null;
      const ptr = module._sample_pixels(
        Math.floor(x),
        Math.floor(y),
        Math.floor(width),
        Math.floor(height),
      );
      const len = module._sample_pixels_len();
      const expected = Math.floor(width) * Math.floor(height) * 4;
      return ptr !== 0 && len === expected
        ? module.HEAPU8.slice(ptr, ptr + len)
        : null;
    },
    samplePixel: (x: number, y: number) => {
      const ptr = module._sample_pixels(Math.round(x), Math.round(y), 1, 1);
      const len = module._sample_pixels_len();
      if (ptr === 0 || len < 4) return null;
      // Read the 4 RGBA bytes directly off the live heap (robust to
      // ALLOW_MEMORY_GROWTH; the static buffer is overwritten by the next call).
      const b = module.HEAPU8;
      return {
        r: b[ptr]! / 255,
        g: b[ptr + 1]! / 255,
        b: b[ptr + 2]! / 255,
        a: b[ptr + 3]! / 255,
      };
    },
    // Host-owned text read-backs. These implement the wasm
    // reads `RenderCoreCanvasEngine.installTextLayoutSource` used to do against
    // the raw wasm `_text_*` exports — the engine now interns the string node id
    // and calls these, keeping the byte→LayoutResult parse engine-side.
    layoutSnapshot: (nodeId: number) => {
      // ORDER CONTRACT (`wasm_api.rs`): `_text_layout_snapshot(id)` SERIALIZES
      // into the static buffer and returns its pointer; `_len` returns the
      // length of THAT serialize — it must be read AFTER the snapshot call (else
      // it carries the previous snapshot's length and the slice runs off).
      const ptr = module._text_layout_snapshot(nodeId);
      const len = module._text_layout_snapshot_len(nodeId);
      if (len === 0 || ptr === 0) return null;
      // Copy the bytes off the heap before returning — HEAPU8.buffer can be
      // detached/grown by a later wasm call, and the static return buffer is
      // overwritten by the next snapshot call.
      return module.HEAPU8.slice(ptr, ptr + len);
    },
    // Canonical text sizing. The heap dance and the `_len`-after-call ORDER
    // CONTRACT are the module's, so the shared channel owns both: this host
    // only names which module they run against.
    //
    // KEEP THIS ON `_text_layout_metrics`. The same wasm artifact also exports a
    // `_measure_*` trio — the surfaceless store the NATIVE shell measures with,
    // because its painting core sits behind an async IPC boundary. Those read a
    // SEPARATE font store that this host never feeds (`registerFont` above
    // targets `_register_font`), so they would answer with the bundled Inter for
    // every family: plausible, finite and wrong. Web measures through the store
    // its own fonts land in — the one that also paints.
    textLayoutMetrics: createRenderCoreTextLayoutMetricsTransport(module),
    textLayoutSnapshot: createRenderCoreTextLayoutSnapshotTransport(module),
    textOutlines: createRenderCoreTextOutlinesTransport(module),
    sampleFrame: (width: number, height: number) => {
      if (width <= 0 || height <= 0) return null;
      const ptr = module._sample_pixels(0, 0, width, height);
      const len = module._sample_pixels_len();
      const expected = width * height * 4;
      if (ptr === 0 || len < expected) return null;
      // Copy off the live heap into a standalone Uint8ClampedArray — the static
      // wasm buffer is overwritten by the next sample_pixels, and HEAPU8.buffer
      // can detach on a later memory grow.
      const data = new Uint8ClampedArray(
        module.HEAPU8.slice(ptr, ptr + expected),
      );
      return { data, width, height };
    },
  };
}
