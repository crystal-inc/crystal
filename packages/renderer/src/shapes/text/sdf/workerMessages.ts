/**
 * Typed contract between sdfWorkerHost (main thread) and sdfWorker (worker).
 *
 * One batched request → one batched response, both transferring an
 * ArrayBuffer to avoid per-glyph copy across the worker boundary. Offsets
 * index into the concatenated sdfBitmaps buffer so callers can slice
 * without a memcpy.
 */

export interface SdfGenRequest {
  type: 'generate';
  /** Caller-assigned monotonic id; mirrored in the response for correlation. */
  requestId: number;
  /** Raw TTF/OTF binary. Transferred to worker — caller must not reuse. */
  fontBuffer: ArrayBuffer;
  /** Glyph IDs to rasterize (deduped, in deterministic order). */
  glyphIds: readonly number[];
  /** Variable-font axis values applied via HarfBuzz setVariations before extraction. */
  axes: Readonly<Record<string, number>>;
  /** Tile size in pixels (square). 64 is the project default — see MSDF_GLYPH_SIZE. */
  sdfSize: number;
  /** Distance-field range in pixels — see SDF_PXRANGE. */
  pxRange: number;
}

export interface SdfGlyphMetrics {
  glyphId: number;
  /** Inked width of the glyph in font-design units, scaled to target px (= sdfSize px tile coordinates). */
  width: number;
  height: number;
  xOffset: number;
  yOffset: number;
  xAdvance: number;
}

export interface SdfGenResponse {
  type: 'generated';
  requestId: number;
  glyphIds: readonly number[];
  /**
   * Byte offsets into `sdfBitmaps`, one per glyph (length === glyphIds.length).
   * Slice via `new Uint8Array(sdfBitmaps, offsets[i], 3 * sdfSize * sdfSize)`
   * for the RGB SDF bytes of glyph i.
   */
  offsets: Uint32Array;
  sdfBitmaps: ArrayBuffer;
  metrics: readonly SdfGlyphMetrics[];
}

export interface SdfGenError {
  type: 'error';
  requestId: number;
  message: string;
}

export type WorkerToHost = SdfGenResponse | SdfGenError;
export type HostToWorker = SdfGenRequest;
