/**
 * Lazy-load harfbuzzjs WASM. Mirrors canvaskit/loader.ts so the rest of the
 * text pipeline can use sync `getHarfBuzz()` after async `loadHarfBuzz()`
 * resolved.
 *
 * Concurrent callers share the same in-flight promise — no double-load.
 * Singleton state is module-level — process-wide, not test-isolated.
 * Tests must `vi.resetModules()` between cases.
 *
 * harfbuzzjs is already used in the SDF worker (sdfWorker.ts imports it).
 * This module brings the same library to the main thread so we can drop
 * CanvasKit's font-loading + cmap-lookup role.
 */
import * as hb from 'harfbuzzjs';

type HbModule = typeof hb;

let instance: HbModule | null = null;
let pending: Promise<HbModule> | null = null;

export async function loadHarfBuzz(): Promise<HbModule> {
  if (instance) return instance;
  if (pending) return pending;
  pending = (async () => {
    try {
      // harfbuzzjs ESM module auto-initializes; no factory call needed.
      // Touch the module to force resolution of any internal init.
      // The classes (Blob, Face, Font) are usable as soon as the import resolves.
      instance = hb;
      return hb;
    } catch (err) {
      pending = null;
      throw err;
    }
  })();
  return pending;
}

/** Returns the loaded harfbuzzjs module, or null before `loadHarfBuzz()` resolves. */
export function getHarfBuzz(): HbModule | null {
  return instance;
}
