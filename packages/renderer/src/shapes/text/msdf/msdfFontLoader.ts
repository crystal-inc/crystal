/**
 * App-facing loader for a single MSDF .fnt asset.
 *
 * Lives in the renderer (not apps/web) so the consumer never has to import
 * pixi.js directly — Assets.load + BitmapFont registration are renderer
 * concerns. Apps call this with the bundled .fnt URL (Vite `?url`) plus the
 * CSS triple, and the renderer routes the loaded BitmapFont into the local
 * msdfFontRegistry so TextShape.buildSprites can dispatch per run.
 */
import { Assets, type BitmapFont } from 'pixi.js';
import { registerMsdfFont } from './msdfFontRegistry';

/**
 * Normalize an msdf-bmfont-xml-baked BitmapFont to the dynamic SDF worker's
 * yOffset convention. PixiJS BitmapTextPipe renders glyphs at
 * `bt.y + (font.baseLineOffset + char.yOffset) * scale`. Two encodings exist:
 *
 *   - msdf-bmfont-xml (.fnt): `char.yOffset = cell_top_from_line_top` (raw)
 *   - sdfWorker.ts (dynamic): `char.yOffset = cell_top_from_line_top - baseLineOffset`
 *     (pre-compensated so PixiJS's +baseLineOffset cancels out)
 *
 * If we don't normalize, dynamic fonts render glyphs at `lineTop + intended`
 * but static .fnt-loaded fonts render `baseLineOffset*scale` LOWER on screen
 * (lineTop + baseLineOffset + intended). At 32px Inter that's ~7.5px — visibly
 * shifts Inter text down, makes underlines appear to cut through glyph middles
 * (because the underline math anchors to lineTopY, not to glyph cells).
 *
 * Normalize by mutating each char's yOffset in place. Idempotent guard via a
 * symbol so accidental double-load doesn't double-shift.
 */
const NORMALIZED = Symbol.for('@repo/renderer/msdfFontLoader/normalized');
function normalizeStaticFontYOffsets(font: BitmapFont): void {
  const tagged = font as unknown as Record<symbol, boolean>;
  if (tagged[NORMALIZED]) return;
  const baseLineOffset = font.baseLineOffset;
  if (baseLineOffset === 0) {
    tagged[NORMALIZED] = true;
    return;
  }
  for (const key in font.chars) {
    font.chars[key]!.yOffset -= baseLineOffset;
  }
  tagged[NORMALIZED] = true;
}

export interface LoadMsdfFontOptions {
  /** Fetchable URL (typically a Vite `?url` import of the bundled .fnt). */
  url: string;
  /** CSS font-family the MSDF variant maps onto, e.g. 'Inter'. */
  family: string;
  /** CSS numeric weight, 100-900. */
  weight: number;
  /** CSS italic flag. */
  italic: boolean;
}

/**
 * Fetch + parse the .fnt via PixiJS's Assets pipeline (which auto-registers
 * it as a BitmapFont because the .fnt declares `distanceField=msdf`), then
 * index the loaded font's actual `fontFamily` (as declared by the .fnt
 * header — AssetPack uses the file stem) under the supplied CSS triple in
 * the renderer's MSDF registry.
 */
export async function loadMsdfFontFromUrl(opts: LoadMsdfFontOptions): Promise<void> {
  const font = await Assets.load(opts.url);
  normalizeStaticFontYOffsets(font);
  registerMsdfFont({
    family: opts.family,
    weight: opts.weight,
    italic: opts.italic,
    // AssetPack-emitted .fnt sets `fontFamily` from the file stem. PixiJS's
    // BitmapFont parser surfaces that as the loaded object's `fontFamily`
    // property — use it directly.
    bitmapFontFamily: font.fontFamily,
    // Static = pre-baked .fnt loaded from a Vite `?url` import. Tells the
    // dynamic SDF extractor to skip worker bakes for this tuple — the
    // bundled binary is frozen and re-baking from a different TTF would
    // overwrite the higher-quality static atlas.
    source: 'static',
  });
}
