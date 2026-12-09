import type { FontLoader } from '@repo/renderer';
import type { WorkspaceSurface } from '@repo/workspace/surface';
import type {
  FontPort,
  FontFamilyStyles,
} from '@crystal/universal-plugin/session';
import { getSharedFontLoader } from '@/features/editor/core/fonts/bootstrapWebFonts';
import { FONT_LIST } from '@/features/editor/core/fonts/fontList';

/**
 * The product fonts port: the SDK's neutral `createFonts` capability
 * drives this over the shared font loader (`getSharedFontLoader().ensureFontLoaded`)
 * + the designer-visible `FONT_LIST`. `figma.loadFontAsync({ family, style })` →
 * `runtime.fonts.load`; `figma.listAvailableFontsAsync()` → `runtime.fonts.list`.
 *
 * The loader speaks `(family, weight: number, italic: boolean)`; a figma plugin
 * speaks a `style` STRING ("Bold", "Regular Italic", …). {@link parseFontStyle}
 * bridges the two. `list()` groups `FONT_LIST` by family → the SDK flattens it to
 * figma's per-style `{ family, style }[]`. `awaitReady()` maps to the host's
 * font-prewarm control (figma has no equivalent — `loadFontAsync` IS the wait).
 */

const WEIGHT_BY_NAME: Record<string, number> = {
  thin: 100,
  hairline: 100,
  extralight: 200,
  ultralight: 200,
  light: 300,
  regular: 400,
  normal: 400,
  book: 400,
  medium: 500,
  semibold: 600,
  demibold: 600,
  bold: 700,
  extrabold: 800,
  ultrabold: 800,
  black: 900,
  heavy: 900,
};

const NAME_BY_WEIGHT: Record<number, string> = {
  100: 'Thin',
  200: 'Extra Light',
  300: 'Light',
  400: 'Regular',
  500: 'Medium',
  600: 'Semi Bold',
  700: 'Bold',
  800: 'Extra Bold',
  900: 'Black',
};

/** Parse a figma style string ("Bold Italic", "Regular", …) → `(weight, italic)`. */
export function parseFontStyle(style: string): {
  weight: number;
  italic: boolean;
} {
  const s = style.toLowerCase();
  const italic = /italic|oblique/.test(s);
  const cleaned = s.replace(/italic|oblique/g, '').replace(/[\s-]/g, '');
  return { weight: WEIGHT_BY_NAME[cleaned] ?? 400, italic };
}

/** The style names available for one family: one per weight, plus italics when supported. */
function stylesForEntry(
  weights: readonly number[],
  italicCapable: boolean,
): string[] {
  const upright = weights.map((w) => NAME_BY_WEIGHT[w] ?? String(w));
  if (!italicCapable) return upright;
  const italics = upright.map((n) =>
    n === 'Regular' ? 'Italic' : `${n} Italic`,
  );
  return [...upright, ...italics];
}

export function createFontsPort(
  surface: WorkspaceSurface,
  getLoader: () => FontLoader = getSharedFontLoader,
): FontPort {
  return {
    load(family, style) {
      const { weight, italic } = parseFontStyle(style);
      return getLoader().ensureFontLoaded(family, weight, italic);
    },
    async list(): Promise<FontFamilyStyles[]> {
      return FONT_LIST.map((f) => ({
        family: f.family,
        styles: stylesForEntry(f.weights, f.italicCapable !== false),
      }));
    },
    awaitReady() {
      return surface.controls?.awaitFontsReady?.() ?? Promise.resolve();
    },
  };
}
