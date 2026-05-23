import { registerFont } from '@repo/renderer';

// Vite `?url` imports turn the bundled binary into a fetchable URL the browser
// can `fetch().arrayBuffer()`. The TTF is shipped under `apps/web/src/assets/
// fonts/` so the binary travels with the app and dev/prod both work without
// touching `public/`.
import interRegularUrl from '@/assets/fonts/Inter-Regular.ttf?url';

let bootstrapped: Promise<void> | null = null;

/**
 * Fetch + register the bundled CanvasKit-rasterized fonts.
 *
 * Idempotent — subsequent calls share the same in-flight promise so the
 * binaries are fetched and registered exactly once per page lifetime. Must
 * resolve before any text node tries to paint; the engine's first
 * `TextShape.recompute()` calls `getTypefaceForFamily('Inter')` which throws
 * unless the registry has an entry for the family (or any fallback).
 *
 * v1 registers Inter Regular only — the registry currently keys by family
 * (not family + weight), and registering Bold under the same `'Inter'` key
 * would replace the Regular entry. Bold/italic glyph rendering through the
 * atlas is a follow-up that requires extending the registry's keying scheme.
 */
export function bootstrapCanvasKitFonts(): Promise<void> {
  if (bootstrapped) return bootstrapped;
  bootstrapped = (async () => {
    const buf = await fetch(interRegularUrl).then((res) => res.arrayBuffer());
    await registerFont('Inter', buf);
  })();
  return bootstrapped;
}
