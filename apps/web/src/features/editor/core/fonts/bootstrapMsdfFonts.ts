import { loadMsdfFontFromUrl } from '@repo/renderer';

// Vite `?url` imports turn each bundled MSDF asset into a fetchable URL.
// AssetPack output paths are stable per the generator config — file names
// match the input TTF stems (Inter-Regular.fnt etc.).
import interRegularFnt from '@/assets/fonts/msdf/Inter-Regular.fnt?url';
import interBoldFnt from '@/assets/fonts/msdf/Inter-Bold.fnt?url';
import interItalicFnt from '@/assets/fonts/msdf/Inter-Italic.fnt?url';
import interBoldItalicFnt from '@/assets/fonts/msdf/Inter-BoldItalic.fnt?url';

interface MsdfVariant {
  fntUrl: string;
  cssFamily: string;
  cssWeight: number;
  cssItalic: boolean;
}

const VARIANTS: readonly MsdfVariant[] = [
  { fntUrl: interRegularFnt,    cssFamily: 'Inter', cssWeight: 400, cssItalic: false },
  { fntUrl: interBoldFnt,       cssFamily: 'Inter', cssWeight: 700, cssItalic: false },
  { fntUrl: interItalicFnt,     cssFamily: 'Inter', cssWeight: 400, cssItalic: true  },
  { fntUrl: interBoldItalicFnt, cssFamily: 'Inter', cssWeight: 700, cssItalic: true  },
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
