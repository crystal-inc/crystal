/**
 * Typed contract between sdfWorkerHost (main thread) and sdfWorker (worker).
 *
 * One batched request → one batched response, both transferring an
 * ArrayBuffer to avoid per-glyph copy across the worker boundary. Offsets
 * index into the concatenated sdfBitmaps buffer so callers can slice
 * without a memcpy.
 *
 * Boot handshake (three messages, in order):
 *   1. Worker → Host: `worker-ready`. Sent by the worker as soon as its
 *      `self.onmessage` handler is registered. Tells the host it is safe to
 *      send `init-wasm` — without this gate the host's `postMessage` can
 *      race the worker's module load and the message silently disappears
 *      under some browser / bundler combinations.
 *   2. Host → Worker: `init-wasm`. Sent after `worker-ready`. Carries the
 *      msdfgen WASM binary.
 *   3. Worker → Host: `init-wasm-ack`. Sent after the worker stores the
 *      bytes. The host treats this as the "WASM is loaded" gate; it holds
 *      back every `generate` post until this lands.
 *
 * After the handshake completes, normal request/response begins:
 *   - Host → Worker: `generate` — per-bake request. The worker uses
 *     msdfgenHost to bake one MSDF bitmap per codepoint and returns a
 *     batched response.
 *   - Worker → Host: `generated` or `error` (correlated by `requestId`).
 */

export interface SdfGenRequest {
  type: 'generate';
  /** Caller-assigned monotonic id; mirrored in the response for correlation. */
  requestId: number;
  /**
   * Stable content key for the font binary (the registry's SHA-256 hash).
   * The worker caches the loaded msdfgen + harfbuzzjs handles per fontKey
   * (1 entry — msdfgen holds a single font module-globally) so consecutive
   * bakes of the same font skip re-parsing it in both libraries.
   */
  fontKey: string;
  /** Raw TTF/OTF binary. Transferred to worker — caller must not reuse. */
  fontBuffer: ArrayBuffer;
  /**
   * Glyph IDs to rasterize (deduped, in deterministic order). Echoed
   * verbatim in the response so callers correlate per-glyph metrics back
   * to their cmap entries. The worker itself bakes via `codepoints[i]`
   * (msdfgen-wasm takes Unicode codepoints, not font-specific glyph IDs).
   */
  glyphIds: readonly number[];
  /**
   * Codepoints parallel to `glyphIds` — `codepoints[i]` is the Unicode
   * codepoint for the glyph at index i. msdfgen-wasm's `bakeGlyph` API
   * takes codepoints (it does its own cmap lookup internally via FreeType),
   * so callers MUST provide them. For canonical glyph-id-only callers,
   * use `shapeCodepointsToGlyphs` upstream to capture both arrays.
   */
  codepoints: readonly number[];
  /**
   * Variable-font axis values. msdfgen-wasm does NOT currently honor
   * axes — it bakes at the font's default axis configuration. The field
   * is preserved here for protocol compatibility with the rest of the
   * pipeline (extractor / prewarm pass axes through to identify each
   * (family, weight, italic) tuple's source TTF), and will become
   * load-bearing once msdfgen-wasm or a successor exposes axis control.
   */
  axes: Readonly<Record<string, number>>;
  /** Target tile size in pixels. 64 is the project default — see MSDF_GLYPH_SIZE. */
  sdfSize: number;
  /** Distance-field range in pixels — see SDF_PXRANGE. */
  pxRange: number;
}

/**
 * One-time worker initialization carrying the msdfgen-wasm binary. The
 * main thread fetches the WASM via Vite's `?url` import + fetch, then
 * transfers the resulting ArrayBuffer to the worker. The worker caches
 * the bytes and lazily instantiates the msdfgen module on first
 * `generate` request.
 */
export interface SdfInitWasmRequest {
  type: 'init-wasm';
  /** Raw msdfgen.wasm binary. Transferred to worker — caller must not reuse. */
  bytes: ArrayBuffer;
}

/**
 * Per-glyph BMFont-style positioning metrics, expressed in the same target
 * pixel space as the SDF tile (`sdfSize` pixels per tile dimension).
 *
 * `width` and `height` are the VARIABLE per-glyph bitmap dimensions
 * returned by msdfgen-wasm (NOT a fixed sdfSize×sdfSize tile); the
 * downstream sdfFontBuilder packs these variable rects into the atlas.
 *
 * Per-glyph metrics consumed by PixiJS's `AbstractBitmapTextPipe`.
 */
export interface SdfGlyphMetrics {
  glyphId: number;
  /** Variable per-glyph bitmap width in pixels (was: full sdfSize tile). */
  width: number;
  /** Variable per-glyph bitmap height in pixels (was: full sdfSize tile). */
  height: number;
  /**
   * Horizontal offset from the glyph's pen position (line cursor x) to the
   * tile's left edge. msdfgen-wasm puts pxRange/2 of padding on each side,
   * so the inked glyph's leftmost stem lands at `penX + xOffset + pxRange/2`.
   */
  xOffset: number;
  /**
   * Vertical offset compensated for PixiJS's render-time math. PixiJS draws
   * each glyph at `baseLineOffset + char.yOffset`, so the worker pre-cancels
   * `baseLineOffset` here so the cell top lands at
   * `lineTop + cellTopFromLineTop`.
   */
  yOffset: number;
  /** Horizontal advance to the next glyph's pen position, in target pixels. */
  xAdvance: number;
}

/**
 * Font-level metrics derived from msdfgen-wasm's FontMetrics + the per-em
 * scale used to render glyphs. Drives PixiJS BitmapText's line stepping and
 * baseline math — must match the inked-glyph scale or multi-line text
 * rides over itself.
 */
export interface SdfFontMetrics {
  /** Tile size used as the font's `fontSize` in BMFont coordinates (= sdfSize). */
  fontSize: number;
  /**
   * Total line height in BMFont coordinates. PixiJS uses this for
   * line-to-line cadence inside multi-line BitmapText.
   */
  lineHeight: number;
  /**
   * PixiJS's `baseLineOffset` semantic = `lineHeight - base` where `base` is
   * the typographic baseline distance from line top.
   */
  baseLineOffset: number;
  /**
   * Font's units-per-em (e.g. 2048 for Inter/Roboto, 1000 for Pacifico).
   * msdfgen-wasm's own metrics are normalized to em fractions, so this
   * value comes from harfbuzzjs's `Face.upem` — the authoritative
   * TrueType `head.unitsPerEm`. Consumed by the stroke pipeline to
   * convert HarfBuzz SVG path coordinates (in design units) back into
   * pixels at render time.
   */
  upem: number;
}

export interface SdfGenResponse {
  type: 'generated';
  requestId: number;
  glyphIds: readonly number[];
  /**
   * Byte offsets into `sdfBitmaps`, one per glyph (length === glyphIds.length).
   * Each glyph's bitmap occupies `metrics[i].width * metrics[i].height * 4`
   * bytes (RGBA8) starting at `offsets[i]`. Glyphs that returned null from
   * the baker (whitespace, .notdef, etc.) have a zero-byte slice and their
   * metrics report width = height = 0.
   */
  offsets: Uint32Array;
  sdfBitmaps: ArrayBuffer;
  metrics: readonly SdfGlyphMetrics[];
  fontMetrics: SdfFontMetrics;
  /**
   * SVG path strings parallel to `glyphIds`. Empty string for glyphs with
   * no outline (whitespace / .notdef). Populated by the worker via
   * harfbuzzjs's `Font.glyphToPath(glyphId)` alongside each SDF bake — the
   * vector-stroke pipeline (`buildStrokeGraphics`) consumes them to
   * tessellate text outlines as PIXI.Graphics paths.
   */
  glyphPathsSvg: readonly string[];
}

export interface SdfGenError {
  type: 'error';
  requestId: number;
  message: string;
}

/**
 * Boot handshake — worker → host. Sent once, right after the worker
 * registers its `self.onmessage` handler. The host uses this as the gate
 * for sending `init-wasm`; without it the WASM init message can race the
 * worker's module load and be lost.
 */
export interface SdfWorkerReady {
  type: 'worker-ready';
}

/**
 * Boot handshake — worker → host. Sent once after the worker stores the
 * msdfgen WASM bytes from `init-wasm`. Resolves the host-side `wasmReady`
 * promise that gates every outgoing `generate`.
 */
export interface SdfInitWasmAck {
  type: 'init-wasm-ack';
}

export type WorkerToHost = SdfGenResponse | SdfGenError | SdfWorkerReady | SdfInitWasmAck;
export type HostToWorker = SdfGenRequest | SdfInitWasmRequest;
