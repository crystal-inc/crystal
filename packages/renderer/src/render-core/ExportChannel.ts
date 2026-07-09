/**
 * The renderer → TS OFFSCREEN EXPORT channel (X2 — Phase-7 export).
 *
 * render-core's `export_node` wasm export (`wasm_api.rs`) renders a node's
 * subtree to an offscreen Skia surface at `scale`× its world visual bounds and
 * encodes it as PNG or JPEG. This channel is the typed TS seam over that FFI —
 * the thing apps/web's Export button + the SDK `exportNode` façade call to get
 * the encoded bytes back.
 *
 * It mirrors {@link ReadbackChannel}'s wasm-boundary convention exactly:
 *   - `_export_node(id, scale, format, quality)` SERIALIZES the encoded bytes into
 *     a static return buffer and returns its pointer;
 *   - `_export_node_len()` reports that buffer's byte length — read AFTER the
 *     serialize (order contract);
 *   - the bytes are copied off `HEAPU8` before returning (the heap can be
 *     detached/grown, and the static buffer is overwritten by the next call).
 *
 * SVG export is a SEPARATE pure-engine serialization path (X1 —
 * `@repo/engine/svg-export`), not a raster; PDF is unavailable in v1 (the web
 * Skia build lacks the `pdf` feature). This channel is ONLY the PNG/JPG raster
 * half.
 *
 * MAIN-THREAD: the wasm call is synchronous (render-core wraps a main-thread
 * WebGL2 context), so this returns the bytes inline. The async `Promise` façade —
 * which keeps the Export UI's `await` ergonomics AND makes a future
 * OffscreenCanvas/worker move transparent — lives one layer up
 * (`RenderCoreCanvasEngine.exportNode` / the SDK façade), not here.
 */

/**
 * Resolves a string node id to the interned numeric id render-core's wasm exports
 * take. The delta serializer (`DeltaSerializerV2.internedId`) owns this intern
 * table, so callers bind this to `serializer.internedId.bind(...)`. Returns
 * `undefined` when the id was never interned or has been retired — the channel
 * degrades to `null` (never a bogus zero-byte "image").
 */
export type ExportNodeIdResolver = (nodeId: string) => number | undefined;

/** The raster formats X2 supports. SVG is X1 (a string, separate path); PDF is a
 * documented v1 gap (`unavailable`). */
export type ExportFormat = 'png' | 'jpg';

/**
 * The FFI format code as it crosses the wasm boundary — MUST match render-core's
 * `EXPORT_FORMAT_PNG` / `EXPORT_FORMAT_JPEG` in `render/engine/export.rs`. A drift
 * here silently exports the wrong format, so the map is the single TS-side source
 * of truth pinned by the channel test.
 */
export const EXPORT_FORMAT_CODE: Readonly<Record<ExportFormat, number>> = {
  png: 0,
  jpg: 1,
};

/** JPEG quality when the caller doesn't specify one (the mainstream tool's default). PNG
 * ignores quality (lossless). */
export const DEFAULT_JPEG_QUALITY = 90;

export interface ExportNodeOptions {
  /** Device scale — `1`, `2`, `0.5`, … The offscreen surface is `bounds × scale`. */
  scale: number;
  format: ExportFormat;
  /** JPEG quality `1..=100` (render-core clamps); ignored for PNG. */
  quality?: number;
}

export interface ExportChannel {
  /**
   * Render node `nodeId`'s subtree offscreen at `opts.scale`× its world visual
   * bounds and return the encoded PNG/JPEG bytes. Synchronous (a user-initiated
   * export reads it inline). Returns `null` — never a truncated/placeholder
   * image — when the id was never interned / has been retired, the scale is
   * non-positive, or render-core produced an empty buffer (unknown id / over-cap
   * size / alloc failure); the caller reports that as a failed export.
   */
  exportNode(nodeId: string, opts: ExportNodeOptions): Uint8Array | null;
}

/** Wasm exports the export channel reaches (leading-underscore C ABI fns). */
export interface RenderCoreExportExports {
  /**
   * Render node `id`'s subtree at `scale`× its world visual bounds, encode it
   * (`format` 0 = PNG, 1 = JPEG @ `quality`), stash the bytes into a static
   * buffer, and return its pointer. Pair with `_export_node_len` (call AFTER).
   */
  _export_node(id: number, scale: number, format: number, quality: number): number;
  /** Byte length of the last `_export_node` buffer (call AFTER it). */
  _export_node_len(): number;
  HEAPU8: Uint8Array;
}

/**
 * The real {@link ExportChannel} over a render-core wasm module. `idResolver`
 * maps string node ids to the interned numeric ids the wasm exports take.
 */
export function createRenderCoreExportChannel(
  mod: RenderCoreExportExports,
  idResolver: ExportNodeIdResolver,
): ExportChannel {
  return {
    exportNode(nodeId: string, opts: ExportNodeOptions): Uint8Array | null {
      const id = idResolver(nodeId);
      if (id === undefined) return null;
      if (!(opts.scale > 0)) return null;

      const code = EXPORT_FORMAT_CODE[opts.format];
      const quality = Math.round(opts.quality ?? DEFAULT_JPEG_QUALITY);

      // ORDER CONTRACT (render-core `wasm_api.rs`): `_export_node` SERIALIZES the
      // encoded bytes into the static buffer and returns its pointer;
      // `_export_node_len` reports the length of THAT serialize — it MUST be read
      // AFTER. Reading it first returns the PREVIOUS export's length (mirrors the
      // text-snapshot / sample-pixels order bug).
      const ptr = mod._export_node(id, opts.scale, code, quality);
      const len = mod._export_node_len();
      if (ptr === 0 || len === 0) return null;

      // Copy the bytes off the heap before returning — `HEAPU8.buffer` can be
      // detached/grown by a later wasm call, and the static return buffer is
      // overwritten by the next `export_node` call. `.slice` copies into a fresh
      // ArrayBuffer the caller owns.
      return mod.HEAPU8.slice(ptr, ptr + len);
    },
  };
}

/**
 * Stub {@link ExportChannel} for callers that don't have a render-core module yet
 * (e.g. the PixiJS fallback, or before the engine is attached). Every export
 * returns `null` so a consumer degrades to "export unavailable" rather than
 * silently downloading nothing.
 */
export function createStubExportChannel(): ExportChannel {
  return {
    exportNode(): Uint8Array | null {
      return null;
    },
  };
}
