/**
 * Static MSDF rendering path for shipped fonts (Inter primarily).
 *
 * The build script `apps/web/scripts/generate-msdf-fonts.mjs` generates
 * AssetPack MSDF atlases at `apps/web/src/assets/fonts/msdf/`. Runtime
 * is in `apps/web/src/features/editor/core/fonts/bootstrapMsdfFonts.ts`
 * (added in a later task).
 *
 * Constants here are the single source of truth — the build script reads
 * them via duplication (it's a Node script, can't import from the
 * renderer); if they ever drift, the SDF distance-to-alpha math in
 * PixiJS's built-in SdfShader produces edge softness mismatches between
 * Inter glyphs (static MSDF) and other fonts (dynamic SDF — Stage B).
 * Pin and never diverge.
 */

/** MSDF glyph tile size (px per side). Matches the build script. */
export const MSDF_GLYPH_SIZE = 64;

/**
 * Distance-field range in pixels. Production MSDF typically uses 4-8.
 * PixiJS's SdfShader reads this as `uDistance` and uses it for the
 * smoothstep edge softness calculation. Must match across static
 * (Stage A) and dynamic (Stage B) atlases or edge widths drift between
 * fonts.
 */
export const SDF_PXRANGE = 4;

export { hasMsdfFont, isStaticMsdfFont, getMsdfFontFamily, registerMsdfFont, unregisterMsdfFont, clearMsdfFontEntry, findNearestMsdfInFamily, onMsdfRegistered, clearMsdfRegistry, type MsdfFontEntry } from './msdfFontRegistry';
export { loadMsdfFontFromUrl, type LoadMsdfFontOptions } from './msdfFontLoader';
export { buildBitmapTextForRun, type RunPlacement, type BuildBitmapTextOptions } from './msdfRunRenderer';
export { createStaticPathExtractor, type StaticPathExtractor } from './staticPathExtractor';
export {
  createStaticStrokePathBridge,
  getStaticStrokePathBridge,
  setStaticStrokePathBridge,
  type StaticStrokePathBridge,
  type CreateStaticStrokePathBridgeOpts,
} from './staticStrokePathBridge';
export {
  buildStrokeGraphics,
  type BuildStrokeGraphicsInput,
  type ResolvedTextStroke,
  // Renamed at the barrel because msdfRunRenderer also exports a `RunPlacement` type
  // with a different shape ({ x, y }: line-top position). Stroke pipeline uses
  // `{ run, baseX, baseY }`. Both names retained at module level — distinct path.
  type RunPlacement as StrokeRunPlacement,
} from './buildStrokeGraphics';
