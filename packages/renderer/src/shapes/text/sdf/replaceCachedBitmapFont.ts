/**
 * Atomic cache-swap + deferred-destroy for a BitmapFont under its canonical
 * MSDF Cache key.
 *
 * Both the dynamic bake path (`sdfFontBuilder.ts`) and the static-atlas load
 * path (`loadStaticMsdfAtlas.ts`) install a fresh BitmapFont under the same
 * `msdfBitmapCacheKeyFromFamily` key, replacing whatever was there before.
 * The OLD font can't be destroyed synchronously: live BitmapText sprites still
 * reference its page textures for a frame or two (until each TextShape's
 * `onMsdfRegistered → dirty → recompute` swaps them). Destroying immediately
 * would yank the GPU pages out and paint those sprites transparent.
 *
 * So this peeks the prior entry, swaps in the new one, then defers the prior's
 * destroy: through the store's tracked `scheduleDeferredDestroy` when a store is
 * wired, otherwise an untracked `setTimeout` fallback (fine for callers that
 * don't tear the engine down within the window — test fixtures + legacy
 * callers).
 *
 * Deliberately does NOT call `registerMsdfFont` — the two callers register with
 * different arguments (parsed-from-family vs explicit cssFamily/weight/italic),
 * so each does its own register at the call site.
 */
import { type BitmapFont, Cache } from 'pixi.js';
import { getCachedMsdfBitmapFontByFamily, msdfBitmapCacheKeyFromFamily } from '../keys';
import { DESTROY_AFTER_REPLACE_MS, type SdfBitmapFontStore } from './sdfBitmapFontStore';

export function replaceCachedBitmapFont(
  bitmapFontFamily: string,
  font: BitmapFont,
  fontStore?: SdfBitmapFontStore,
): void {
  const cacheKey = msdfBitmapCacheKeyFromFamily(bitmapFontFamily);
  const oldFont = getCachedMsdfBitmapFontByFamily(bitmapFontFamily);
  if (oldFont) Cache.remove(cacheKey);
  Cache.set(cacheKey, font);
  if (oldFont && oldFont !== font) {
    if (fontStore) {
      fontStore.scheduleDeferredDestroy(oldFont);
    } else {
      // No store wired — untracked timer fallback. Acceptable because callers
      // that go through this path don't tear the engine down within the window.
      setTimeout(() => {
        try {
          oldFont.destroy();
        } catch {
          // Already destroyed by another path — swallow.
        }
      }, DESTROY_AFTER_REPLACE_MS);
    }
  }
}
