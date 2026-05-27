import { loadMsdfFontFromUrl } from '@repo/renderer';

// Vite `?url` imports turn each bundled MSDF asset into a fetchable URL.
// AssetPack output paths are stable per the generator config — file names
// match the input TTF stems (Inter-Regular.fnt etc.).
//
// Bundle policy: ONLY Regular + Bold ship as static MSDF. Italic +
// bold-italic atlases are not pre-baked — they're generated dynamically
// from the bundled `InterVariable-Italic.ttf` by the SDF worker on first
// use (see bootstrapCanvasKitFonts FONTS list, which registers the italic
// TTF at both 400 + 700 weight slots with per-slot `axes`). Cumulative
// GPU savings vs bundling all 4 atlases: ~32MB (2048×2048 RGBA8 × 2).
import interRegularFnt from '@/assets/fonts/msdf/Inter-Regular.fnt?url';
import interBoldFnt from '@/assets/fonts/msdf/Inter-Bold.fnt?url';

interface MsdfVariant {
  fntUrl: string;
  cssFamily: string;
  cssWeight: number;
  cssItalic: boolean;
}

const VARIANTS: readonly MsdfVariant[] = [
  { fntUrl: interRegularFnt, cssFamily: 'Inter', cssWeight: 400, cssItalic: false },
  { fntUrl: interBoldFnt,    cssFamily: 'Inter', cssWeight: 700, cssItalic: false },
];

let bootstrapped: Promise<void> | null = null;

/**
 * Load every bundled MSDF .fnt via the renderer's `loadMsdfFontFromUrl`,
 * which internally calls PixiJS's `Assets.load` (auto-registering the .fnt
 * as a BitmapFont because it declares `distanceField=msdf`) and then indexes
 * each (family, weight, italic) → bitmapFontFamily in the renderer's MSDF
 * registry so `TextShape.buildSprites` can dispatch per-run.
 *
 * Idempotent — concurrent callers share the in-flight promise; subsequent
 * calls after success no-op. On failure the memo resets so a later call can
 * retry from a clean state.
 */
export function bootstrapMsdfFonts(): Promise<void> {
  if (bootstrapped) return bootstrapped;
  bootstrapped = (async () => {
    try {
      await Promise.all(
        VARIANTS.map((v) =>
          loadMsdfFontFromUrl({
            url: v.fntUrl,
            family: v.cssFamily,
            weight: v.cssWeight,
            italic: v.cssItalic,
          }),
        ),
      );
    } catch (err) {
      bootstrapped = null;
      console.error('[bootstrapMsdfFonts] MSDF font registration failed:', err);
      throw err;
    }
  })();
  return bootstrapped;
}
