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
 *
 * v1.x cleanup is via `FinalizationRegistry` registered inside each class's
 * constructor (see harfbuzzjs/dist/index.mjs) — `.destroy()` is not part of
 * the public surface. We let GC handle it.
 *
 * webgl-sdf-generator API:
 *   - `initSDFGenerator()` — factory; one shared generator per worker
 *   - `generate(w, h, svgPath, viewBox, maxDistance, exponent?)` →
 *     Uint8Array of length `w * h` (single channel)
 *   - viewBox is `[left, top, right, bottom]` in path coordinate space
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
  // SDF padding in font-design units: `pxRange` tile pixels worth of falloff
  // around the inked edge, scaled into design-unit space. The viewBox then
  // expands by this on all sides so the SDF distance ramp doesn't clip at the
  // tile border. Mirrors the convention used by the static MSDF atlas built
  // by `apps/web/scripts/generate-msdf-fonts.ts`.
  const paddingDU = (req.pxRange * upem) / req.sdfSize;
  // Design-unit-to-tile-pixel scale (uniform on both axes since the viewBox
  // is square per glyph: its extents include the padding on each side).
  // Inked content occupies `sdfSize - 2 * pxRange` tile pixels.

  for (let i = 0; i < req.glyphIds.length; i++) {
    const gid = req.glyphIds[i] as number;
    offsets[i] = i * bytesPerTile;

    const svgPath = font.glyphToPath(gid);
    const ext = font.glyphExtents(gid);

    // HarfBuzz returns extents in font-design units with y-up. Empty / .notdef
    // glyphs (whitespace, missing glyphs) can return undefined — fall back to
    // a full em box so the tile is well-formed and the SDF is uniformly
    // "outside" (no path → all-zero bitmap, fine for whitespace).
    const xBearing = ext?.xBearing ?? 0;
    const yBearing = ext?.yBearing ?? 0;
    const widthDU = ext?.width ?? upem;
    const heightDU = ext?.height ?? -upem; // y-up: typically negative

    // Map HarfBuzz y-up extents to webgl-sdf-generator y-down viewBox in
    // design units. Origin (0, 0) is glyph baseline at x=0; the visible
    // glyph spans [xBearing, xBearing+width] × [yBearing+height, yBearing]
    // in y-up DU. Flip y and pad by paddingDU on every side.
    const left = xBearing - paddingDU;
    const right = xBearing + widthDU + paddingDU;
    const top = -yBearing - paddingDU;
    const bottom = -(yBearing + heightDU) + paddingDU;

    const singleChannel = generator.generate(
      req.sdfSize,
      req.sdfSize,
      svgPath,
      [left, top, right, bottom],
      req.pxRange,
    );

    // Replicate single-channel SDF into RGB (see file header for shader rationale).
    const tile = new Uint8Array(sdfBitmaps, offsets[i] as number, bytesPerTile);
    for (let p = 0, dst = 0; p < singleChannel.length; p++) {
      const v = singleChannel[p] as number;
      tile[dst++] = v;
      tile[dst++] = v;
      tile[dst++] = v;
    }

    // Metrics expressed in tile-pixel coordinates so the host's positioning
    // math is uniform with the static MSDF path (which also stores px-space
    // metrics in its BMFont JSON).
    //
    // `width` / `height` describe the FULL tile (sdfSize × sdfSize); the
    // SDF padding is encoded by `xOffset` / `yOffset` shifting the tile
    // origin `pxRange` pixels in from the glyph's bearing-box corner.
    //
    // `xAdvance` is `glyphHAdvance` in design units scaled into tile pixels
    // using the same DU→px scale derived from the per-glyph viewBox above
    // (`sdfSize / (widthDU + 2*paddingDU)`). When `widthDU` is 0 (e.g. the
    // space glyph, which has no extents but has an advance), we fall back
    // to scaling by `sdfSize / upem` — a coarse but well-defined unit. The
    // host carries its own DU→px scale derived from the requested font size,
    // so this only matters for relative within-tile geometry; Task 22's
    // host will re-derive advances from harfbuzz shaping anyway.
    const duToPx =
      widthDU > 0 ? req.sdfSize / (widthDU + 2 * paddingDU) : req.sdfSize / upem;
    metrics.push({
      glyphId: gid,
      width: req.sdfSize,
      height: req.sdfSize,
      xOffset: -req.pxRange,
      yOffset: -req.pxRange,
      xAdvance: font.glyphHAdvance(gid) * duToPx,
    });
  }

  return {
    type: 'generated',
    requestId: req.requestId,
    glyphIds: req.glyphIds,
    offsets,
    sdfBitmaps,
    metrics,
  };
}
