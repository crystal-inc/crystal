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
} from '@repo/renderer/render-core/FrameMetricsSnapshot';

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
  _draw_frame: (x: number, y: number) => void;
  // Tiling renderer exports (Task D.6).
  _apply_deltas: (ptr: number, len: number) => void;
  _set_viewport: (
    x: number,
    y: number,
    scale: number,
    w: number,
    h: number,
    dpr: number,
  ) => void;
  /** Returns 0 = Full frame, 1 = Partial (timesliced; re-arm rAF to finish). */
  _render: (nowMs: number, budgetMs: number) => number;
  _set_modifier: (id: number, tx: number, ty: number) => void;
  _set_modifier_box: (
    id: number,
    x: number,
    y: number,
    w: number,
    h: number,
    rotation: number,
  ) => void;
  _set_modifier_corner: (
    id: number,
    r0: number,
    r1: number,
    r2: number,
    r3: number,
  ) => void;
  _clean_modifiers: () => void;
  // Image asset channel (Task C.5) — bytes cross HERE, NOT in the scene delta
  // (the serializer emits only the assetId). Register/unregister by interned id.
  _register_asset: (id: number, ptr: number, len: number) => void;
  _unregister_asset: (id: number) => void;
  // THROWAWAY phase-5 GATE-2 caret spike exports.
  _spike_set_text: (ptr: number, len: number, dpr: number) => void;
  /** Returns a byte pointer to a static [x, y, height] packed as 3 LE f32. */
  _spike_caret_rect: (pos: number) => number;
  // THROWAWAY phase-7 GATE-7 chrome spike export.
  _set_chrome_box: (
    x: number,
    y: number,
    w: number,
    h: number,
    rotation: number,
    dpr: number,
  ) => void;
  // PRODUCTION chrome channel (7a) — push a per-frame chrome buffer (marquee,
  // snap lines, selection, hover, labels, cursors). Empty/zero-len push clears.
  _set_chrome: (ptr: number, len: number) => void;
  // Frame-metrics + VRAM read-back (8a.3) — returns a byte pointer to a static
  // FRAME_METRICS_BYTES buffer (the last render frame's FrameMetrics + the
  // current VramReport). Parsed by `parseFrameMetrics`.
  _read_frame_metrics: () => number;
}

export interface LoadedRenderCore {
  module: RenderCoreModule;
  /** Draw one frame: clears + draws the 120×120 blue rect at (x, y) world coords. */
  drawFrame: (x: number, y: number) => void;
  /**
   * Copy a delta `ArrayBuffer` into the wasm heap and apply it to the Rust
   * scene mirror (bulk or incremental — the header carries the BULK flag).
   */
  applyDeltas: (buf: ArrayBuffer) => void;
  /** Push the camera into the Rust core. */
  setViewport: (
    x: number,
    y: number,
    scale: number,
    w: number,
    h: number,
    dpr: number,
  ) => void;
  /** Render one (possibly timesliced) frame. Returns 0 = Full, 1 = Partial. */
  render: (nowMs: number, budgetMs: number) => number;
  /** Set a per-node drag override (interned id, world-space translation). */
  setModifier: (internedId: number, tx: number, ty: number) => void;
  /**
   * Set a per-node full-box override (interned id, LOCAL x/y/w/h + rotation in
   * degrees) — the resize/rotate/scale gesture in flight. REPLACES the
   * committed box until `cleanModifiers` drops it.
   */
  setModifierBox: (
    internedId: number,
    x: number,
    y: number,
    w: number,
    h: number,
    rotation: number,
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
   * Register an image asset's ENCODED bytes (PNG/JPEG/…) under `assetId` — the
   * separate asset channel (image bytes do NOT travel in the scene delta; the
   * serializer emits only the assetId). The core copies the bytes off the heap
   * and lazily decodes them at first paint. Re-registering an id replaces it.
   */
  registerAsset: (assetId: number, bytes: Uint8Array) => void;
  /** Drop a registered image asset (nodes referencing it show a placeholder). */
  unregisterAsset: (assetId: number) => void;
  // THROWAWAY phase-5 GATE-2 caret spike helpers.
  /** Lay out + paint `text` (UTF-8 to the heap), Inter 24px black, to the screen. */
  spikeSetText: (text: string, dpr: number) => void;
  /** Caret rect for UTF-16 code-unit `pos` against the current spike text. */
  spikeCaretRect: (pos: number) => { x: number; y: number; height: number };
  // THROWAWAY phase-7 GATE-7 chrome spike helper.
  /**
   * Set the selection chrome box (world coords + rotation in radians) + dpr.
   * `render` draws it as a screen-space pass after the content blit.
   */
  setChromeBox: (
    x: number,
    y: number,
    w: number,
    h: number,
    rotation: number,
    dpr: number,
  ) => void;
  /**
   * Push a per-frame chrome buffer (encoded by `serializeChrome`) over the
   * production chrome channel. An empty buffer (len 0) clears all chrome.
   */
  setChrome: (bytes: Uint8Array) => void;
  /**
   * Read the LAST `render` frame's per-frame metrics + the current VRAM report
   * (8a.3). Poll this AFTER `render`. Robust to ALLOW_MEMORY_GROWTH — it parses
   * a fresh `DataView` over the live heap each call.
   */
  readFrameMetrics: () => FrameMetricsSnapshot;
}

/**
 * Load the WASM module, bind it to `canvas`'s WebGL2 context, and run `init_gl`.
 * Throws if the GL context can't be acquired or if `init_gl` returns non-zero.
 */
export async function loadRenderCore(canvas: HTMLCanvasElement): Promise<LoadedRenderCore> {
  const createModule = (
    await import('@repo/render-core/dist/render_core.js')
  ).default as unknown as (arg?: Record<string, unknown>) => Promise<RenderCoreModule>;

  const module = await createModule();

  const ctx = canvas.getContext('webgl2', {
    stencil: true, // REQUIRED — Ganesh surface uses 8 stencil bits.
    antialias: false,
    alpha: false,
    depth: false,
    preserveDrawingBuffer: false,
  });
  if (!ctx) {
    throw new Error('Failed to acquire a WebGL2 context (stencil required).');
  }

  const handle = module.GL.registerContext(ctx, { majorVersion: 2 });
  module.GL.makeContextCurrent(handle);

  const rc = module.ccall(
    'init_gl',
    'number',
    ['number', 'number'],
    [canvas.width, canvas.height],
  );
  if (rc !== 0) {
    throw new Error(`init_gl returned ${rc} (expected 0).`);
  }

  return {
    module,
    drawFrame: (x: number, y: number) => module._draw_frame(x, y),
    applyDeltas: (buf: ArrayBuffer) => {
      const bytes = new Uint8Array(buf);
      const ptr = module._malloc(bytes.length);
      module.HEAPU8.set(bytes, ptr);
      module._apply_deltas(ptr, bytes.length);
      module._free(ptr);
    },
    setViewport: (x, y, scale, w, h, dpr) =>
      module._set_viewport(x, y, scale, w, h, dpr),
    render: (nowMs, budgetMs) => module._render(nowMs, budgetMs),
    setModifier: (internedId, tx, ty) => module._set_modifier(internedId, tx, ty),
    setModifierBox: (internedId, x, y, w, h, rotation) =>
      module._set_modifier_box(internedId, x, y, w, h, rotation),
    setModifierCorner: (internedId, r0, r1, r2, r3) =>
      module._set_modifier_corner(internedId, r0, r1, r2, r3),
    cleanModifiers: () => module._clean_modifiers(),
    registerAsset: (assetId, bytes) => {
      // Same heap dance as applyDeltas: malloc → HEAPU8.set → register → free
      // (the core copies the bytes into its own store, so freeing here is safe).
      const ptr = module._malloc(bytes.length);
      module.HEAPU8.set(bytes, ptr);
      module._register_asset(assetId, ptr, bytes.length);
      module._free(ptr);
    },
    unregisterAsset: (assetId) => module._unregister_asset(assetId),
    spikeSetText: (text: string, dpr: number) => {
      const bytes = new TextEncoder().encode(text);
      const ptr = module._malloc(Math.max(bytes.length, 1));
      module.HEAPU8.set(bytes, ptr);
      module._spike_set_text(ptr, bytes.length, dpr);
      module._free(ptr);
    },
    spikeCaretRect: (pos: number) => {
      const bytePtr = module._spike_caret_rect(pos);
      // Read 3 LE f32 directly off the live heap buffer via a DataView — robust to
      // ALLOW_MEMORY_GROWTH (the cached HEAPF32 view can detach on a memory grow).
      const view = new DataView(module.HEAPU8.buffer, bytePtr, 12);
      return {
        x: view.getFloat32(0, true),
        y: view.getFloat32(4, true),
        height: view.getFloat32(8, true),
      };
    },
    setChromeBox: (x, y, w, h, rotation, dpr) =>
      module._set_chrome_box(x, y, w, h, rotation, dpr),
    setChrome: (bytes: Uint8Array) => {
      // Same heap dance as applyDeltas: malloc → HEAPU8.set → set_chrome → free
      // (the core copies the decoded chrome off the heap, so freeing is safe).
      // A zero-length push still calls through so the core clears its chrome.
      const ptr = module._malloc(Math.max(bytes.length, 1));
      module.HEAPU8.set(bytes, ptr);
      module._set_chrome(ptr, bytes.length);
      module._free(ptr);
    },
    readFrameMetrics: () => {
      const ptr = module._read_frame_metrics();
      // Copy the FRAME_METRICS_BYTES off the live heap into a standalone buffer
      // before parsing — HEAPU8.buffer can detach/grow on a later wasm call, and
      // the static return buffer is overwritten by the next read_frame_metrics.
      const bytes = module.HEAPU8.slice(ptr, ptr + FRAME_METRICS_BYTES);
      return parseFrameMetrics(bytes.buffer);
    },
  };
}
