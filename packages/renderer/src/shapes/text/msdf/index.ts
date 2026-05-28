/**
 * MSDF rendering registry + per-run BitmapText builder.
 *
 * Every MSDF atlas is now baked at runtime by the SDF worker via
 * msdfgen-wasm (see `../sdf/`). This module exposes:
 *
 *   - the registry that maps (family, weight, italic) tuples → registered
 *     BitmapFont names, populated by `sdfFontBuilder.buildDynamicBitmapFont`
 *     after each successful bake,
 *   - the per-run BitmapText builder used by `TextShape.buildSprites`,
 *   - the stroke `PIXI.Graphics` compositor used alongside the BitmapText
 *     fill path.
 *
 * Constants here are the single source of truth for the SDF worker's
 * default size + range; the worker imports them so atlas geometry stays in
 * lockstep with the rendering shader's `uDistance` expectations.
 */

/** MSDF glyph tile size (px per side). Default size for the worker bake. */
export const MSDF_GLYPH_SIZE = 64;

/**
 * Distance-field range in pixels. Production MSDF typically uses 4-8.
 * PixiJS's SdfShader reads this as `uDistance` and uses it for the
 * smoothstep edge softness calculation.
 */
export const SDF_PXRANGE = 4;

export {
  hasMsdfFont,
  getMsdfFontFamily,
  registerMsdfFont,
  unregisterMsdfFont,
  clearMsdfFontEntry,
  findNearestMsdfInFamily,
  onMsdfRegistered,
  notifyMsdfUpdated,
  clearMsdfRegistry,
  type MsdfFontEntry,
} from './msdfFontRegistry';
export { buildBitmapTextForRun, type RunPlacement, type BuildBitmapTextOptions } from './msdfRunRenderer';
export {
  loadStaticMsdfAtlas,
  registerStaticMsdfAtlas,
  reshapeMsdfBmfontJson,
  type StaticAtlasInput,
  type RegisterStaticMsdfAtlasInput,
} from './loadStaticMsdfAtlas';
export {
  buildStrokeGraphics,
  type BuildStrokeGraphicsInput,
  type ResolvedTextStroke,
  // Renamed at the barrel because msdfRunRenderer also exports a `RunPlacement` type
  // with a different shape ({ x, y }: line-top position). Stroke pipeline uses
  // `{ run, baseX, baseY }`. Both names retained at module level — distinct path.
  type RunPlacement as StrokeRunPlacement,
} from './buildStrokeGraphics';
