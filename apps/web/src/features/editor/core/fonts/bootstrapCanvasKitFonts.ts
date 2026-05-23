import { registerFont } from '@repo/renderer';

// Vite `?url` imports turn the bundled binary into a fetchable URL the browser
// can `fetch().arrayBuffer()`. The TTFs ship under `apps/web/src/assets/
// fonts/` so the binaries travel with the app and dev/prod both work without
// touching `public/`.
//
// We bundle TWO variable-font binaries — the upright `InterVariable.ttf` and
// the slanted `InterVariable-Italic.ttf`. Both expose a `wght` (weight) axis
// so a single TTF covers every numeric weight (100-900); the rasterizer
// applies `Font.setVariations({ wght })` per call to instance the requested
// weight at rasterization time.
import interVariableUrl from '@/assets/fonts/InterVariable.ttf?url';
import interVariableItalicUrl from '@/assets/fonts/InterVariable-Italic.ttf?url';

interface FontEntry {
  family: string;
  weight: number;
  italic: boolean;
  url: string;
}

// One entry per slant. The registered `weight: 400` is the registry's "canonical
// weight" for that slant — when a run requests `(Inter, 700, false)`,
// `getNearestRegistered` walks the CSS Fonts L4 algorithm and lands on this
// 400 entry as the only candidate. The atlas keys glyphs by `(fontHash,
// weight, axes...)` so 400 and 700 still get distinct atlas tiles even though
// they share one TTF — see textShape.ts where `axes: 'wght=<weight>'` plus
// `weight` are passed to `getOrAllocGlyph`.
const FONTS: readonly FontEntry[] = [
  { family: 'Inter', weight: 400, italic: false, url: interVariableUrl },
  { family: 'Inter', weight: 400, italic: true, url: interVariableItalicUrl },
];

let bootstrapped: Promise<void> | null = null;

/**
 * Fetch + register the bundled CanvasKit-rasterized fonts.
 *
 * Idempotent — subsequent calls share the same in-flight promise so the
 * binaries are fetched and registered exactly once per page lifetime. Must
 * resolve before any text node tries to paint; the engine's first
 * `TextShape.recompute()` calls `getNearestRegistered('Inter', weight, italic)`
 * which throws unless the registry has an entry for the family.
 *
 * With variable fonts, one TTF per slant covers the full weight range. The
 * rasterizer instantiates the requested weight via `Font.setVariations({
 * wght })`, and the atlas keys distinct weights into distinct tiles so 400
 * and 700 produce visually distinct glyphs from the same source TTF.
 */
export function bootstrapCanvasKitFonts(): Promise<void> {
  if (bootstrapped) return bootstrapped;
  bootstrapped = (async () => {
    await Promise.all(
      FONTS.map(async (f) => {
        const buf = await fetch(f.url).then((res) => res.arrayBuffer());
        await registerFont(f.family, buf, { weight: f.weight, italic: f.italic });
      }),
    );
  })();
  return bootstrapped;
}
