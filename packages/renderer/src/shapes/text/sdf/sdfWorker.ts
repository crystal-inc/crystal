/// <reference lib="webworker" />

/**
 * SDF worker entry point.
 *
 * Receives an `SdfGenRequest` carrying a font binary + glyph IDs + optional
 * variable-font axis values, extracts each glyph outline via HarfBuzz
 * (`glyphToPath`), rasterises it into a square SDF tile via
 * `webgl-sdf-generator`, and returns one batched `SdfGenResponse` whose
 * `sdfBitmaps` ArrayBuffer is transferred (not copied) back to the host.
 *
 * harfbuzzjs v1.x API surface used (verified empirically — see commit
 * 27de5fae + dist/index.d.mts):
 *   - `new hb.Blob(arrayBuffer)` — wraps the font binary
 *   - `new hb.Face(blob, faceIndex)` — typeface (carries `upem`)
 *   - `new hb.Font(face)` — sized font, owns variation state
 *   - `font.setVariations(Variation[])` — variable-font axis values
 *   - `font.glyphToPath(glyphId)` — SVG path string (M/L/Q/C/Z)
 *   - `font.glyphExtents(glyphId)` → `{ xBearing, yBearing, width, height }`
 *   - `font.glyphHAdvance(glyphId)` → number
 *   - `font.hExtents()` → `{ ascender, descender, lineGap }`
 *
 * v1.x cleanup is via `FinalizationRegistry` registered inside each class's
 * constructor (see harfbuzzjs/dist/index.mjs) — `.destroy()` is not part of
 * the public surface. We let GC handle it.
 *
 * webgl-sdf-generator API (see node_modules/webgl-sdf-generator/README.md):
 *   - `initSDFGenerator()` — factory; one shared generator per worker
 *   - `generate(w, h, svgPath, viewBox, maxDistance, exponent?)` →
 *     Uint8Array of length `w * h` (single channel, 127.5 = on-edge)
 *   - viewBox is `[left, top, right, bottom]` in path coordinate space
 *   - maxDistance is also in path coordinate space (NOT in pixels); the
 *     generator's own default (when omitted) is `max(viewBoxW, viewBoxH) / 2`.
 *     Passing a pixel value here makes the SDF essentially binary because the
 *     transition zone collapses to sub-pixel width.
 *
 * Tile layout convention (matches AssetPack's static MSDF / msdf-bmfont-xml):
 *   - Uniform `scaleDuToPx = sdfSize / upem`, applied to every glyph in this
 *     font. The BMFont `fontSize` is `sdfSize` (1 em renders at sdfSize px).
 *   - Each glyph is baked into a fixed `sdfSize × sdfSize` tile. Its inked
 *     content sits flush with the tile's top-left padding (`pxRange` px in
 *     on each side); empty padding fills the remainder.
 *   - Per-glyph metrics describe the FULL tile as the texture frame and
 *     position it via `xOffset = xBearing * scale - pxRange` and
 *     `yOffset = (ascender - yBearing) * scale - pxRange`, so the inked
 *     glyph lands at the right pen-relative position when PixiJS draws.
 *   - `maxDistance` passes `pxRangeDU = pxRange / scaleDuToPx` so the SDF
 *     gradient has the same `pxRange` pixels of falloff the static MSDF
 *     pipeline uses (matches PixiJS's `font.distanceField.range`).
 *
 * Channel layout: webgl-sdf-generator emits a single-channel SDF. The
 * downstream PixiJS `mSDFBit` shader computes `median = R + G + B - min - max`
 * (the middle channel), so replicating the single-channel value into all
 * three of R/G/B keeps the shader's median equal to the original SDF value.
 * The contract in `workerMessages.ts` specifies 3 bytes per pixel for this
 * reason.
 */

import * as hb from 'harfbuzzjs';
import initSDFGenerator, { type SdfGenerator } from 'webgl-sdf-generator';
import type {
  HostToWorker,
  SdfFontMetrics,
  SdfGenError,
  SdfGenRequest,
  SdfGenResponse,
  SdfGlyphMetrics,
} from './workerMessages';

declare const self: DedicatedWorkerGlobalScope;

// Lazy: avoid constructing the GL context until the first message lands.
let sdfGenerator: SdfGenerator | null = null;
function getGenerator(): SdfGenerator {
  if (sdfGenerator === null) {
    sdfGenerator = initSDFGenerator();
  }
  return sdfGenerator;
}

// The worker assumes `req.fontBuffer` is already TTF/OTF. HarfBuzz can't
// read WOFF/WOFF2 bytes — its `Face` parser expects raw SFNT tables, not
// the brotli-compressed wrappers Google Fonts serves by default. The
// production manifest (apps/web/.../googleFontsManifest.ts) sources fonts
// from fontsource's TTF mirror so HarfBuzz, Skia, and the PixiJS Cache
// all see the same byte representation end-to-end.
self.onmessage = (ev: MessageEvent<HostToWorker>): void => {
  const req = ev.data;
  if (req.type !== 'generate') return;
  try {
    const response = generate(req);
    self.postMessage(response, [
      response.sdfBitmaps,
      response.offsets.buffer as ArrayBuffer,
    ]);
  } catch (err) {
    const errMsg: SdfGenError = {
      type: 'error',
      requestId: req.requestId,
      message: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(errMsg);
  }
};

function generate(req: SdfGenRequest): SdfGenResponse {
  const blob = new hb.Blob(req.fontBuffer);
  const face = new hb.Face(blob, 0);
  const font = new hb.Font(face);

  const axisTags = Object.keys(req.axes);
  if (axisTags.length > 0) {
    const variations = axisTags.map(
      (tag) => new hb.Variation(tag, req.axes[tag] as number),
    );
    font.setVariations(variations);
  }

  const generator = getGenerator();
  const bytesPerTile = 3 * req.sdfSize * req.sdfSize; // R = G = B = sdf value
  const sdfBitmaps = new ArrayBuffer(bytesPerTile * req.glyphIds.length);
  const offsets = new Uint32Array(req.glyphIds.length);
  const metrics: SdfGlyphMetrics[] = [];

  const upem = face.upem;
  // Uniform DU → tile-pixel scale, applied to every glyph in this font.
  // BMFont `fontSize` (= `sdfSize`) means 1 em renders at sdfSize px.
  const scaleDuToPx = req.sdfSize / upem;
  // SDF falloff range, in font-design units, matching `req.pxRange` tile
  // pixels of edge antialiasing. webgl-sdf-generator's `maxDistance` is
  // expressed in path-coord units (NOT pixels), so we convert here. The
  // PixiJS BitmapFont `distanceField.range` carries the pixel-space value
  // separately for the shader.
  const pxRangeDU = req.pxRange / scaleDuToPx;

  // Font-level metrics. PixiJS BitmapText uses `lineHeight` for line-to-line
  // cadence and `baseLineOffset` for the first line's baseline placement
  // (see `AbstractBitmapTextPipe._updateContext`). Read directly from the
  // font's hhea/os2 tables via HarfBuzz so multi-line text spaces correctly.
  //
  // HarfBuzz returns y-up DU: ascender > 0 (above baseline), descender < 0
  // (below baseline). `lineGap` >= 0 is the additional leading suggested by
  // the font designer. Standard "natural" lineHeight = ascender - descender
  // + lineGap (all in DU), scaled to tile px.
  const fontExtents = font.hExtents();
  const ascenderDU = fontExtents?.ascender ?? upem;
  const descenderDU = fontExtents?.descender ?? 0;
  const lineGapDU = fontExtents?.lineGap ?? 0;
  const lineHeightPx = (ascenderDU - descenderDU + lineGapDU) * scaleDuToPx;
  const basePx = ascenderDU * scaleDuToPx; // baseline distance from line top
  // PixiJS's XML parser computes `baseLineOffset = lineHeight - base`, i.e.
  // the leading + descender BELOW the baseline. We replicate that semantic
  // here so static MSDF and dynamic SDF go through the pipe identically.
  const baseLineOffsetPx = lineHeightPx - basePx;
  const fontMetrics: SdfFontMetrics = {
    fontSize: req.sdfSize,
    lineHeight: lineHeightPx,
    baseLineOffset: baseLineOffsetPx,
  };

  for (let i = 0; i < req.glyphIds.length; i++) {
    const gid = req.glyphIds[i] as number;
    offsets[i] = i * bytesPerTile;

    const svgPath = font.glyphToPath(gid);
    const ext = font.glyphExtents(gid);

    // HarfBuzz returns extents in font-design units with y-up. Empty / .notdef
    // glyphs (whitespace, missing glyphs) can return undefined — fall back to
    // a zero-extent so the tile is well-formed and the SDF is uniformly
    // "outside" (no path → all-zero bitmap, fine for whitespace).
    const xBearingDU = ext?.xBearing ?? 0;
    const yBearingDU = ext?.yBearing ?? 0;
    const widthDU = ext?.width ?? 0;
    // HarfBuzz `height` is negative for typical glyphs (extends down from
    // yBearing in y-up space). Normalize to a positive inked height.
    const inkedHeightDU = Math.abs(ext?.height ?? 0);

    // The viewBox spans EXACTLY one tile worth of DU (`sdfSize / scaleDuToPx
    // = upem` per axis), positioned so the glyph's inked region sits flush
    // with the tile's top-left padding. Square by construction → the SDF
    // generator maps it 1:1 onto the square output, no axis stretching.
    //
    // y-axis convention: HarfBuzz paths are y-UP (y grows upward, baseline
    // at y=0). webgl-sdf-generator maps `viewBox[1]` (the "top" element) to
    // texture row 0 (the visual top), and `viewBox[3]` (bottom) to the last
    // row. To render a y-up path right-side-up in y-down texture space we
    // need `viewBox[1] > viewBox[3]` — the texture top samples the path's
    // HIGHER y values (i.e. above the glyph), the texture bottom samples
    // LOWER y values (below the glyph).
    //
    // Tile layout: inked top = yBearing (path y-up DU), inked bottom =
    // yBearing + heightDU (heightDU < 0). Add pxRange of padding on each
    // side, then expand to a full square tile by extending DOWNWARD only
    // (so the inked top stays flush with the padding line — glyph baselines
    // align across glyphs of differing heights).
    const viewBoxSizeDU = req.sdfSize / scaleDuToPx; // = upem
    const left = xBearingDU - pxRangeDU;
    const right = left + viewBoxSizeDU;
    const top = yBearingDU + pxRangeDU;
    const bottom = top - viewBoxSizeDU;

    const singleChannel = generator.generate(
      req.sdfSize,
      req.sdfSize,
      svgPath,
      [left, top, right, bottom],
      pxRangeDU,
    );

    // Replicate single-channel SDF into RGB (see file header for shader rationale).
    const tile = new Uint8Array(sdfBitmaps, offsets[i] as number, bytesPerTile);
    for (let p = 0, dst = 0; p < singleChannel.length; p++) {
      const v = singleChannel[p] as number;
      tile[dst++] = v;
      tile[dst++] = v;
      tile[dst++] = v;
    }

    // Per-glyph metrics in BMFont coordinates (target pixel space).
    //
    // Each glyph occupies the TOP-LEFT region of its sdfSize×sdfSize tile:
    // pxRange px of SDF padding on each side around an `inkedW × inkedH`
    // inked rect. The remaining tile area (right + bottom) is empty SDF
    // padding (uniformly "outside"). We size the texture frame to the
    // inked-plus-padding rect so PixiJS draws only that region — drawing
    // the full tile would let the empty padding overflow the line height
    // (especially the bottom padding pushing descenders past where they
    // should land). Matches msdf-bmfont-xml's per-glyph variable cell
    // convention.
    const inkedWidthPx = widthDU * scaleDuToPx;
    const inkedHeightPx = inkedHeightDU * scaleDuToPx;
    const frameWidthPx = inkedWidthPx + 2 * req.pxRange;
    const frameHeightPx = inkedHeightPx + 2 * req.pxRange;
    // `xOffset` shifts the tile's left edge `pxRange` px to the LEFT of the
    // glyph's pen-relative leftmost ink: `penX + xBearing*scale - pxRange`.
    // `yOffset` shifts the tile's top edge so the inked top is at
    // `lineTop + basePx - yBearing*scale` (= `lineTop + (ascender - yBearing) * scale`),
    // with pxRange of padding above. PixiJS draws each glyph at
    // `(baseLineOffset + yOffset) * scale`; since `baseLineOffset = lineHeight - basePx`,
    // we solve `baseLineOffset + yOffset + pxRange = basePx - yBearing * scale`
    // → `yOffset = 2*basePx - lineHeight - yBearing*scale - pxRange`.
    const xOffsetPx = xBearingDU * scaleDuToPx - req.pxRange;
    const yOffsetPx =
      2 * basePx - lineHeightPx - yBearingDU * scaleDuToPx - req.pxRange;
    const xAdvancePx = font.glyphHAdvance(gid) * scaleDuToPx;

    metrics.push({
      glyphId: gid,
      width: frameWidthPx,
      height: frameHeightPx,
      xOffset: xOffsetPx,
      yOffset: yOffsetPx,
      xAdvance: xAdvancePx,
    });
  }

  return {
    type: 'generated',
    requestId: req.requestId,
    glyphIds: req.glyphIds,
    offsets,
    sdfBitmaps,
    metrics,
    fontMetrics,
    // Stub: actual path capture lands in the next task. Keeps the response
    // shape compiling against the contract until the emit lands.
    glyphPathsSvg: [],
  };
}
