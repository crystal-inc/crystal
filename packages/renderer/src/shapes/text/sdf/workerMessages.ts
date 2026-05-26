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

/**
 * Per-glyph BMFont-style positioning metrics, expressed in the same target
 * pixel space as the SDF tile (`sdfSize` pixels per tile dimension).
 *
 * The worker bakes every glyph into a fixed-size square tile, rendering the
 * glyph's inked outline at a uniform per-font scale so all glyphs share the
 * same em-to-tile mapping. The metrics below describe how PixiJS BitmapText
 * should sample and position that tile within the line's coordinate space.
 *
 * Matches the AssetPack static MSDF `.fnt` convention so dynamic SDF and
 * static MSDF render the same way through PixiJS's `AbstractBitmapTextPipe`.
 */
export interface SdfGlyphMetrics {
  glyphId: number;
  /** Texture-frame width to sample from the atlas (= full tile width incl. SDF padding). */
  width: number;
  /** Texture-frame height (= full tile height incl. SDF padding). */
  height: number;
  /**
   * Horizontal offset from the glyph's pen position (line cursor x) to the
   * tile's left edge. The pre-padding side carries the SDF falloff so the
   * inked glyph's leftmost stem lands at `penX + xOffset + pxRange`.
   */
  xOffset: number;
  /**
   * Vertical offset from the line's top to the tile's top edge. As with
   * xOffset, the tile's top `pxRange` pixels are SDF padding above the
   * inked glyph top.
   */
  yOffset: number;
  /** Horizontal advance to the next glyph's pen position, in target pixels. */
  xAdvance: number;
}

/**
 * Font-level metrics derived from HarfBuzz's hExtents (hhea/os2 tables) +
 * the per-em scale used to render glyphs. Drives PixiJS BitmapText's line
 * stepping and baseline math — must match the inked-glyph scale or
 * multi-line text rides over itself.
 */
export interface SdfFontMetrics {
  /** Tile size used as the font's `fontSize` in BMFont coordinates (= sdfSize). */
  fontSize: number;
  /**
   * Total line height in BMFont coordinates, computed from
   * `(ascender - descender + lineGap) * scale_du_to_tile_px`. PixiJS uses
   * this for line-to-line cadence inside multi-line BitmapText.
   */
  lineHeight: number;
  /**
   * PixiJS's `baseLineOffset` semantic = `lineHeight - base` where `base` is
   * the typographic baseline distance from line top. We compute
   * `base = ascender * scale` directly, so `baseLineOffset = lineHeight - ascender*scale`
   * = `(-descender + lineGap) * scale` (the leading + descender below baseline).
   * Matches msdf-bmfont-xml's XML parser convention.
   */
  baseLineOffset: number;
  /**
   * Font's units-per-em (e.g. Inter/Roboto = 2048, Pacifico = 1000, some
   * CFF fonts = 1000). Threaded back through `SdfBitmapFontStore` so the
   * stroke renderer's design-units → pixels conversion uses the correct
   * scale per font instead of a hardcoded 2048 — without this, fonts with
   * non-2048 upem render strokes at the wrong physical size.
   */
  upem: number;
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
  fontMetrics: SdfFontMetrics;
  /**
   * SVG path strings parallel to `glyphIds`. Each entry is the output of
   * HarfBuzz's `font.glyphToPath(gid)` — uses M / L / Q / C / Z commands
   * in font design units (y-UP). Empty string for `.notdef` / glyphs with
   * no outline (whitespace). Consumed on the main thread by the SDF font
   * store and rendered as PIXI.Graphics strokes.
   */
  glyphPathsSvg: readonly string[];
}

export interface SdfGenError {
  type: 'error';
  requestId: number;
  message: string;
}

export type WorkerToHost = SdfGenResponse | SdfGenError;
export type HostToWorker = SdfGenRequest;
