import { registerFont } from '@repo/renderer';

// Vite `?url` imports turn the bundled binary into a fetchable URL the browser
// can `fetch().arrayBuffer()`. The TTFs ship under `apps/web/src/assets/
// fonts/` so the binaries travel with the app and dev/prod both work without
// touching `public/`.
import interRegularUrl from '@/assets/fonts/Inter-Regular.ttf?url';
import interBoldUrl from '@/assets/fonts/Inter-Bold.ttf?url';

interface FontEntry {
  family: string;
  weight: number;
  italic: boolean;
  url: string;
}

// The registry keys by `(family, weight, italic)` — each entry below registers
// one face. Bold and Regular coexist; `getNearestRegistered` picks the right
// face for each run's `(family, weight, italic)` triple at paint time.
const FONTS: readonly FontEntry[] = [
  { family: 'Inter', weight: 400, italic: false, url: interRegularUrl },
  { family: 'Inter', weight: 700, italic: false, url: interBoldUrl },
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
 * Each entry in `FONTS` is registered under its own `(family, weight, italic)`
 * key — registering Bold no longer replaces Regular (and vice-versa). Runs
 * with a `fontWeight` that doesn't exactly match a registered face fall
 * through `getNearestRegistered`'s CSS Fonts L4 weight algorithm to the best
 * available face within the family.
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
