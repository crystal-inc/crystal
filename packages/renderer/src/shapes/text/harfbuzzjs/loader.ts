/**
 * Lazy-load harfbuzzjs WASM. Exposes sync `getHarfBuzz()` after async
 * `loadHarfBuzz()` resolved so the rest of the text pipeline can read
 * the module synchronously once initialization completes.
 *
 * Concurrent callers share the same in-flight promise — no double-load.
 * Singleton state is module-level — process-wide, not test-isolated.
 * Tests must `vi.resetModules()` between cases.
 *
 * harfbuzzjs is also used in the SDF worker (sdfWorker.ts imports it for
 * glyph outline extraction). This module is the main-thread counterpart —
 * fontRegistry uses it for `(family, weight, italic)` cmap lookups and
 * the run segmenter uses it for codepoint coverage checks.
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
