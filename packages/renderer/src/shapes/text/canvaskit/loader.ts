import type { CanvasKit } from 'canvaskit-wasm';

let instance: CanvasKit | null = null;
let pending: Promise<CanvasKit> | null = null;

/**
 * Lazy-load CanvasKit WASM. Subsequent calls return the same instance.
 * Concurrent calls share the same in-flight promise (no double-load).
 *
 * The `locateFile` callback resolves the WASM URL — production builds
 * serve a content-hashed filename from `/assets/`, so this maps the
 * library's generic filename request to whatever asset path Vite emitted.
 */
export async function loadCanvasKit(): Promise<CanvasKit> {
  if (instance) return instance;
  if (pending) return pending;
  pending = (async () => {
    const initModule = (await import('canvaskit-wasm')).default;
    const ck = await initModule({ locateFile: (file: string) => `/assets/${file}` });
    instance = ck;
    return ck;
  })();
  return pending;
}

/** Returns the loaded CanvasKit instance, or null before `loadCanvasKit()` resolves. */
export function getCanvasKit(): CanvasKit | null {
  return instance;
}
