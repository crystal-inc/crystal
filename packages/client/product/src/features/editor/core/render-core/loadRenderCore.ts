/**
 * Spike #0a — minimal loader for the Skia/Rust WASM renderer (`@repo/render-core`).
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
  _resize_surface: (width: number, height: number) => number;
  /** Returns 0 = Full frame, 1 = Partial (timesliced; re-arm rAF to finish). */
  _render: (nowMs: number, budgetMs: number) => number;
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
  /** DEV-TOOLS: toggle the phantom-pixel correctness probe (`on != 0`). */
  _set_phantom_check: (on: number) => void;
  _set_modifier: (id: number, tx: number, ty: number) => void;
  /** `flip_horizontal` is `0`/`1` — the C ABI has no bool. */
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
  _register_asset: (id: number, ptr: number, len: number) => void;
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
  // geometry + auto-resize box-fit read these after the flip. `_text_layout_snapshot`
  // returns a byte pointer to a static glyph-complete snapshot buffer of
  // `_text_layout_snapshot_len` bytes; `_text_extents` returns a byte pointer to
  // 2×LE-f32 [content_width, total_height]; `_measure_label` returns a one-line
  // advance width. A cache miss yields len 0 / a zero pointer.
  _text_layout_snapshot: (id: number) => number;
  _text_layout_snapshot_len: (id: number) => number;
  _text_extents: (id: number) => number;
  _measure_label: (ptr: number, len: number, fontSize: number) => number;
  // Offscreen raster-export channel — a BUDGETED, RESUMABLE job, not a single
  // call. `_export_node` (a node's subtree at `scale`× its world visual bounds,
  // encoded as `format` 0 = PNG / 1 = JPEG @ `quality`) and `_export_region`
  // (the ordered roots through an explicit camera) START a job and produce no
  // bytes and returns its request id; `_export_step()` advances production work,
  // `_export_status(id)` reports the addressed state, `_export_cancel(id)` is
  // idempotent, and `_export_take(id)` stashes that request's terminal bytes
  // and returns its pointer, then `_export_take_len` reports that buffer's
  // length (call AFTER — the same order contract as `_sample_pixels` / the text
  // snapshots). A zero pointer / zero length signals "no export" (unknown id /
  // non-positive scale / over-cap size / a job something cancelled).
  _export_node: (
    id: number,
    scale: number,
    format: number,
    quality: number,
    contentsOnly: number,
  ) => number;
  _export_region: (
    viewportX: number,
    viewportY: number,
    scale: number,
    width: number,
    height: number,
    dpr: number,
    background: number,
  ) => number;
  _export_step: () => number;
  _export_status: (id: number) => number;
  _export_cancel: (id: number) => void;
  _export_take: (id: number) => number;
  _export_take_len: () => number;
  // Vector PDF export (`export_node_pdf`). Emits node `id`'s subtree as
  // a resolution-independent PDF via krilla (no scale/format/quality), stashes the
  // bytes in a static buffer, and returns its pointer; `_export_node_pdf_len`
  // reports that buffer's length (call AFTER — same order contract as `_export_node`).
  // The companion status distinguishes bounded scene failures; a zero pointer /
  // zero length on a completed status still signals a hard `PdfExportError`.
  _export_node_pdf: (id: number, contentsOnly: number) => number;
  /** Starts an addressed, resumable PDF export job. */
  _export_node_pdf_begin: (id: number, contentsOnly: number) => number;
  _export_node_pdf_job_status: (id: number) => number;
  _export_node_pdf_take: (id: number) => number;
  _export_node_pdf_cancel: (id: number) => void;
  /** Terminal status for the last synchronous PDF call; mirrors `_export_status`. */
  _export_node_pdf_status: () => number;
  _export_node_pdf_len: () => number;
  // The degradation report for the PDF the LAST `_export_node_pdf` produced —
  // published beside the bytes and read with the same call, because the next
  // export overwrites it. A loss the emitter recorded and nobody read is a
  // silent export.
  _export_node_pdf_report: () => number;
  _export_node_pdf_report_len: () => number;
}

export interface LoadedRenderCore {
  module: RenderCoreModule;
  /**
   * The raster-export functions export the
   * `RenderCoreCanvasEngine` builds its `ExportChannel` from (`getExportChannel`).
   * Identical to `module` (which satisfies `RenderCoreExportExports` via
   * `_export_node` / `_export_step` / `_export_take` / `HEAPU8`); exposed under
   * the typed name the engine's `RenderCoreHandle.rasterExport` expects.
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
  resizeSurface: (width: number, height: number) => void;
  /** Render one (possibly timesliced) frame. Returns 0 = Full, 1 = Partial. */
  render: (nowMs: number, budgetMs: number) => number;
  /** Set a per-node drag override (interned id, world-space translation). */
  setModifier: (internedId: number, tx: number, ty: number) => void;
  /**
   * Set a per-node full-box override (interned id, LOCAL x/y/w/h + rotation and
   * shear in degrees + the mirror bit) — the resize/rotate/scale gesture in
   * flight. REPLACES the committed local box until `cleanModifiers` drops it;
   * a multi-selection resize shears members that sit at an angle to the
   * selection box and mirrors them past the anchor, so the preview needs both.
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
  /** DEV-TOOLS: toggle the render-core phantom-pixel correctness probe. */
  setPhantomCheck: (on: boolean) => void;
  /**
   * Register an image asset's ENCODED bytes (PNG/JPEG/…) under `assetId` — the
   * separate asset channel (image bytes do NOT travel in the scene delta; the
   * serializer emits only the assetId). The core copies the bytes off the heap
   * and lazily decodes them at first paint. Re-registering an id replaces it.
   */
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
   * EYEDROPPER PIXEL READ-BACK (9b.7). The RGBA (0–255 channels) of a single
   * DEVICE pixel at top-left screen-space `(x, y)` off the painted GL/Skia
   * surface — the only renderer→TS pixel channel besides the text snapshots.
   * Skia returns top-left-origin pixels (it flips the GL bottom-left framebuffer
   * internally), so `(x, y)` is the SAME screen space the content was painted in.
   * Returns `null` on an out-of-bounds / failed read. Used by the eyedropper for
   * color-picking from render-core.
   */
  samplePixel: (
    x: number,
    y: number,
  ) => { r: number; g: number; b: number; a: number } | null;
  /**
   * Host-owned text extents read-back. Rendered `{ width, height }`
   * of a text node BY ITS INTERNED numeric id, decoded from the `_text_extents`
   * static buffer. `null` on a cache miss (unknown / not-yet-laid-out id, or a
   * zero-size read on a non-empty node) so the auto-resize system falls back to
   * an in-thread measurement rather than collapsing the box.
   */
  textExtents: (nodeId: number) => { width: number; height: number } | null;
  /**
   * Host-owned glyph-complete layout snapshot bytes of a text node
   * BY ITS INTERNED numeric id — the wire the engine decodes via
   * `decodeLayoutSnapshot` for the editor caret/selection geometry. A COPY off
   * the live heap; `null` on a cache miss (len 0 / zero pointer).
   */
  layoutSnapshot: (nodeId: number) => Uint8Array | null;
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
}

/**
 * Callbacks the loader fires around a WebGL context-loss/restore cycle. The
 * loader owns the GL re-acquire + `reinit_gl`; the CALLER owns the scene
 * re-upload (it holds the serializer / doc) — so on restore the loader calls
 * `onContextRestored`, and the caller must re-bulk-apply the scene, re-push the
 * viewport/chrome, re-register fonts+assets, and render one frame.
 */
export interface RenderCoreCallbacks {
  /** Fired after a `webglcontextlost` event (the rAF loop should pause). */
  onContextLost?: () => void;
  /**
   * Fired after a `webglcontextrestored` event + a successful `reinit_gl`. The
   * core has a FRESH, empty `RenderState` — the caller must re-bulk-apply the
   * scene (`serializeBulk` → `applyDeltas`), re-push viewport/chrome, re-register
   * fonts/assets, and render. `reinitOk` is false if `reinit_gl` failed (the
   * re-acquired context couldn't be wrapped) — the caller should surface an error.
   */
  onContextRestored?: (reinitOk: boolean) => void;
}

/**
 * Load the WASM module, bind it to `canvas`'s WebGL2 context, and run `init_gl`.
 * Throws if the GL context can't be acquired or if `init_gl` returns non-zero.
 */
export async function loadRenderCore(
  canvas: HTMLCanvasElement,
  callbacks: RenderCoreCallbacks = {},
): Promise<LoadedRenderCore> {
  const createModule = (await import('@repo/render-core/dist/render_core.js'))
    .default as unknown as (
    arg?: Record<string, unknown>,
  ) => Promise<RenderCoreModule>;

  const module = await createModule();

  const GL_ATTRS: WebGLContextAttributes = {
    stencil: true, // REQUIRED — Ganesh surface uses 8 stencil bits.
    antialias: false,
    alpha: false,
    depth: false,
    preserveDrawingBuffer: false,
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
    const handle = module.GL.registerContext(ctx, { majorVersion: 2 });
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
  };

  let glContext = acquireAndInit('init_gl');
  let contextLost = false;
  let disposed = false;

  /**
   * WebGL context-loss handler. `preventDefault()` is mandatory —
   * without it the browser will NOT fire `webglcontextrestored`. We mark the
   * core lost (the rAF loop owner skips `render()` while lost — no no-op spins)
   * and notify the caller to pause.
   */
  const onContextLost = (e: Event): void => {
    e.preventDefault();
    contextLost = true;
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
    } catch {
      reinitOk = false;
    }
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

  canvas.addEventListener('webglcontextlost', onContextLost, false);
  canvas.addEventListener('webglcontextrestored', onContextRestored, false);
  document.addEventListener('visibilitychange', onVisibilityOrShow, false);
  window.addEventListener('pageshow', onVisibilityOrShow, false);

  const teardown = (): void => {
    if (disposed) return;
    disposed = true;
    canvas.removeEventListener('webglcontextlost', onContextLost, false);
    canvas.removeEventListener(
      'webglcontextrestored',
      onContextRestored,
      false,
    );
    document.removeEventListener('visibilitychange', onVisibilityOrShow, false);
    window.removeEventListener('pageshow', onVisibilityOrShow, false);
    // Force-release the GL context (frees it toward the ~16-per-page cap) so a
    // StrictMode double-mount / page nav doesn't leak. The Rust `RenderState`
    // is left to be reclaimed when the module is GC'd; the context is the scarce
    // resource. `WEBGL_lose_context.loseContext()` is the canonical release.
    try {
      glContext.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // best-effort — observation only
    }
  };

  return {
    module,
    // The raster-export exports the engine builds its `ExportChannel` from (X2).
    // `module` satisfies `RenderCoreExportExports` structurally (`_export_node` /
    // `_export_step` / `_export_take` / `HEAPU8`) — same object, different typed
    // name. That structural check is what makes the ABI drift a TYPE error here:
    // the interface is pinned against the Rust exports by a text guard in
    // `packages/render-core/tests/wasm_exports_consistency.rs`.
    rasterExport: module,
    isContextLost: () => contextLost,
    teardown,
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
    render: (nowMs, budgetMs) => module._render(nowMs, budgetMs),
    setModifier: (internedId, tx, ty) =>
      module._set_modifier(internedId, tx, ty),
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
    setPhantomCheck: (on: boolean) => module._set_phantom_check(on ? 1 : 0),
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
    samplePixel: (x: number, y: number) => {
      const ptr = module._sample_pixels(Math.round(x), Math.round(y), 1, 1);
      const len = module._sample_pixels_len();
      if (ptr === 0 || len < 4) return null;
      // Read the 4 RGBA bytes directly off the live heap (robust to
      // ALLOW_MEMORY_GROWTH; the static buffer is overwritten by the next call).
      const b = module.HEAPU8;
      return { r: b[ptr]!, g: b[ptr + 1]!, b: b[ptr + 2]!, a: b[ptr + 3]! };
    },
    // Host-owned text read-backs. These implement the wasm
    // reads `RenderCoreCanvasEngine.installTextLayoutSource` used to do against
    // the raw wasm `_text_*` exports — the engine now interns the string node id
    // and calls these, keeping the byte→LayoutResult parse engine-side.
    textExtents: (nodeId: number) => {
      const ptr = module._text_extents(nodeId);
      if (ptr === 0) return null;
      // Copy off the heap before reading — `HEAPU8.buffer` DETACHES on wasm
      // memory growth, so a view onto it is only valid until the next wasm call.
      const view = new DataView(module.HEAPU8.slice(ptr, ptr + 8).buffer);
      const width = view.getFloat32(0, true);
      const height = view.getFloat32(4, true);
      // A zero-size read on a non-empty node means the layout cache hasn't been
      // populated for it this frame — treat it as a miss so the caller falls
      // back to an in-thread measurement rather than collapsing the box.
      if (width === 0 && height === 0) return null;
      return { width, height };
    },
    layoutSnapshot: (nodeId: number) => {
      // ORDER CONTRACT (`wasm_api::readback`): `_text_layout_snapshot(id)` SERIALIZES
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
  };
}
