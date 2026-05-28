/**
 * Maps (family, weight, italic) → the BitmapFont family name that PixiJS
 * resolves through `BitmapFont.install`. Populated at runtime by the SDF
 * worker bake pipeline (`sdfFontBuilder.ts` calls `registerMsdfFont` after
 * `Cache.set(...)` lands the freshly-baked BitmapFont).
 *
 * The bitmapFontFamily name is whatever the bake emits — convention is
 * `msdfBitmapFontFamily` (see `shapes/text/keys.ts`).
 * We index by the CSS family + weight + italic triple so
 * `TextShape.buildSprites` can dispatch per-run without caring about MSDF
 * naming.
 */
import { Cache } from 'pixi.js';
import { fontTupleKey as keyOf } from '@repo/engine/nodes';
import { msdfBitmapCacheKey } from '../keys';

export interface MsdfFontEntry {
  family: string;       // CSS family, e.g. 'Inter'
  weight: number;       // 100..900
  italic: boolean;
  bitmapFontFamily: string;  // PixiJS BitmapFont fontFamily
}

const registry = new Map<string, MsdfFontEntry>();
const registrationListeners = new Set<(entry: MsdfFontEntry) => void>();

export function registerMsdfFont(entry: MsdfFontEntry): void {
  registry.set(keyOf(entry.family, entry.weight, entry.italic), entry);
  // Notify subscribers (typically the engine) that an MSDF font landed —
  // text nodes that had no MSDF at their last recompute now do, and the
  // engine needs a re-render kick because the registry sits entirely
  // outside PixiJS's `document.fonts` loading-done events (BitmapFont
  // registers via Assets.load, not via the CSS FontFaceSet).
  for (const listener of registrationListeners) {
    try {
      listener(entry);
    } catch (e) {
      console.warn('msdfFontRegistry registration listener threw', e);
    }
  }
}

export function hasMsdfFont(family: string, weight: number, italic: boolean): boolean {
  return registry.has(keyOf(family, weight, italic));
}

export function getMsdfFontFamily(family: string, weight: number, italic: boolean): string | null {
  return registry.get(keyOf(family, weight, italic))?.bitmapFontFamily ?? null;
}

/**
 * Cold-start fallback lookup. When `hasMsdfFont(target)` is false but the
 * caller still needs something to render with, return ANY MSDF entry in
 * the same family. Used by `TextShape`'s dispatch so e.g. italic content
 * on a freshly-opened doc renders with the upright Regular atlas during
 * the ~200-500 ms while the dynamic SDF worker bakes the italic from the
 * bundled variable TTF — instead of going invisible for that window.
 *
 * Pick order:
 *   1. Same italic, closest weight (Bold-italic → Regular-italic).
 *   2. Same weight, opposite italic (Bold-italic → Bold-upright).
 *   3. Any other entry in the family.
 *
 * Returns the entry's identifying tuple — caller looks up the
 * bitmapFontFamily via `getMsdfFontFamily` and renders with that. Returns
 * null when the family has no MSDF entries at all (e.g. first paint on
 * a brand-new picker font before any bake completes).
 */
export function findNearestMsdfInFamily(
  family: string,
  weight: number,
  italic: boolean,
): { family: string; weight: number; italic: boolean } | null {
  const familyEntries: MsdfFontEntry[] = [];
  for (const entry of registry.values()) {
    if (entry.family === family) familyEntries.push(entry);
  }
  if (familyEntries.length === 0) return null;

  // Pass 1 — same italic, closest weight (linear scan since weights are
  // 100-step buckets; full sort is overkill).
  let bestSameItalic: MsdfFontEntry | null = null;
  let bestSameItalicDelta = Infinity;
  for (const e of familyEntries) {
    if (e.italic !== italic) continue;
    const delta = Math.abs(e.weight - weight);
    if (delta < bestSameItalicDelta) {
      bestSameItalic = e;
      bestSameItalicDelta = delta;
    }
  }
  if (bestSameItalic) {
    return { family: bestSameItalic.family, weight: bestSameItalic.weight, italic: bestSameItalic.italic };
  }

  // Pass 2 — same weight, opposite italic.
  for (const e of familyEntries) {
    if (e.weight === weight) {
      return { family: e.family, weight: e.weight, italic: e.italic };
    }
  }

  // Pass 3 — any entry in the family.
  const first = familyEntries[0]!;
  return { family: first.family, weight: first.weight, italic: first.italic };
}

/**
 * Subscribe to MSDF font registrations. The listener fires AFTER each
 * `registerMsdfFont` populates the map. Used by the engine wiring layer to
 * trigger a full-scene re-render when a BitmapFont becomes available — text
 * runs that previously skipped (no MSDF) can now paint.
 *
 * Also fires for `notifyMsdfUpdated` — that path uses the same listener
 * fan-out because the engine response is identical (mark dirty so
 * TextShape re-builds its BitmapText off the now-updated `font.chars`).
 *
 * Returns an unsubscribe function.
 */
export function onMsdfRegistered(listener: (entry: MsdfFontEntry) => void): () => void {
  registrationListeners.add(listener);
  return () => {
    registrationListeners.delete(listener);
  };
}

/**
 * Re-fire the registration listeners for an EXISTING entry without
 * mutating the registry. Used by the incremental atlas-append path:
 * `appendGlyphsToFont` adds new glyphs into the BitmapFont's `chars` dict
 * in place, but PixiJS `BitmapText` instances constructed BEFORE the
 * append have already cached their layout with the old chars set. Without
 * a re-paint signal those sprites stay blank for the newly-baked glyphs
 * until something else dirties the scene.
 *
 * Calling this after a successful append wakes the engine's `markDirty`
 * (wired via `onMsdfRegistered`) which dirty-flags every TextShape; the
 * next `onUpdate` rebuilds the BitmapText off the updated `chars`.
 *
 * No-op when the (family, weight, italic) tuple isn't registered — the
 * append couldn't have happened for an unknown font, so we never reach
 * this branch in practice.
 */
export function notifyMsdfUpdated(family: string, weight: number, italic: boolean): void {
  const entry = registry.get(keyOf(family, weight, italic));
  console.log(`[sdf-debug] notifyMsdfUpdated family=${family} weight=${weight} italic=${italic} entryExists=${entry !== undefined} listenerCount=${registrationListeners.size}`);
  if (!entry) return;
  for (const listener of registrationListeners) {
    try {
      listener(entry);
    } catch (e) {
      console.warn('msdfFontRegistry update listener threw', e);
    }
  }
}

/** Test-only — wipe the registry between tests. */
export function clearMsdfRegistry(): void {
  registry.clear();
  registrationListeners.clear();
}

/**
 * Remove a single `(family, weight, italic)` slot from the registry.
 * No-op when the slot is absent (idempotent — eviction can fire for an
 * already-cleared slot under some teardown orderings).
 *
 * Listeners are NOT notified — they fire on REGISTRATION only, so an
 * evicted slot that later re-registers will trigger them again naturally.
 */
export function unregisterMsdfFont(family: string, weight: number, italic: boolean): void {
  registry.delete(keyOf(family, weight, italic));
}

/**
 * One-shot cleanup for an MSDF slot: drops the BitmapFont from PixiJS's
 * global `Cache` AND removes the (family, weight, italic) entry from the
 * MSDF registry. After this returns, `hasMsdfFont` reports false and
 * `BitmapText` constructions referencing the slot's cache key fail their
 * lookup — necessary on LRU eviction so live BitmapText sprites can't
 * sample about-to-be-destroyed GPU pages.
 *
 * Lives in the renderer (not the host app) so the cache-key derivation
 * convention stays co-located with `sdfFontBuilder`'s `Cache.set` call site
 * — both route through `msdfBitmapCacheKey` (shapes/text/keys.ts).
 */
export function clearMsdfFontEntry(family: string, weight: number, italic: boolean): void {
  const cacheKey = msdfBitmapCacheKey(family, weight, italic);
  if (Cache.has(cacheKey)) Cache.remove(cacheKey);
  unregisterMsdfFont(family, weight, italic);
}
