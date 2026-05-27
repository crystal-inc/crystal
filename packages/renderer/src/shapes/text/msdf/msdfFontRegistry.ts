/**
 * Maps (family, weight, italic) → the BitmapFont family name that PixiJS
 * resolves through `BitmapFont.install`. Populated at app boot by
 * `bootstrapMsdfFonts.ts` after `Assets.load(...)` resolves each .fnt.
 *
 * The bitmapFontFamily name is whatever the `.fnt` declares (AssetPack
 * defaults to the file stem, e.g. 'Inter-Regular'). We index by the CSS
 * family + weight + italic triple so TextShape.buildSprites can dispatch
 * per-run without caring about MSDF naming.
 */
import { Cache } from 'pixi.js';

export interface MsdfFontEntry {
  family: string;       // CSS family, e.g. 'Inter'
  weight: number;       // 100..900
  italic: boolean;
  bitmapFontFamily: string;  // PixiJS BitmapFont fontFamily as declared in the .fnt
  /**
   * Provenance of this MSDF entry. `'static'` = pre-baked .fnt loaded at
   * boot (e.g. bundled Inter); these never re-bake because the source
   * binary is frozen. `'dynamic'` = worker-baked from a TTF; these CAN
   * and SHOULD re-bake when a new subset entry arrives (latin-ext,
   * cyrillic, …), because the BitmapFont's chars dict is the union of
   * codepoints across whichever subsets had been registered at the time
   * of the last bake — a later-arriving subset must extend the union or
   * its codepoints render as `.notdef`. Defaults to `'dynamic'` when
   * absent (legacy) since the dynamic path is the more common production
   * path; static callers must pass `'static'` explicitly.
   */
  source?: 'static' | 'dynamic';
}

const registry = new Map<string, MsdfFontEntry>();
const registrationListeners = new Set<(entry: MsdfFontEntry) => void>();

function keyOf(family: string, weight: number, italic: boolean): string {
  return `${family}|${weight}|${italic ? 'italic' : 'normal'}`;
}

export function registerMsdfFont(entry: MsdfFontEntry): void {
  const prior = registry.get(keyOf(entry.family, entry.weight, entry.italic));
  if (prior && prior.source === 'static' && entry.source === 'dynamic') {
    // Refuse the overwrite. A dynamic worker-baked atlas should never replace
    // a static pre-baked .fnt — the static binary is frozen, higher quality,
    // and has full glyph coverage; the dynamic atlas would only contain the
    // doc's current codepoints. The caller's `isStaticMsdfFont` guard should
    // have caught this upstream — this is a defensive belt that prevents a
    // race from corrupting the registry. Surface it loudly so the underlying
    // race is investigated rather than silently swallowed.
    console.warn(
      '[msdfFontRegistry] refusing to overwrite STATIC entry with DYNAMIC for',
      `${entry.family} ${entry.weight}${entry.italic ? ' italic' : ''}`,
      '— upstream `isStaticMsdfFont` check missed a static entry. New:',
      entry.bitmapFontFamily,
      'Existing:',
      prior.bitmapFontFamily,
    );
    return;
  }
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

/**
 * Provenance check — true iff the (family, weight, italic) slot is filled
 * by a STATIC pre-baked MSDF (bundled .fnt). Used by the dynamic SDF
 * extractor to skip worker bakes for tuples already covered by a frozen
 * static binary (e.g. Inter), while still allowing re-bakes for dynamic
 * MSDF tuples when a new Unicode subset registers (so latin-ext glyphs
 * can land in the BitmapFont's chars dict on a later subset-fetch tick).
 */
export function isStaticMsdfFont(family: string, weight: number, italic: boolean): boolean {
  return registry.get(keyOf(family, weight, italic))?.source === 'static';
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
 * Returns an unsubscribe function.
 */
export function onMsdfRegistered(listener: (entry: MsdfFontEntry) => void): () => void {
  registrationListeners.add(listener);
  return () => {
    registrationListeners.delete(listener);
  };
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
 * convention `${family}-${weight}-${normal|italic}-MSDF-bitmap` stays
 * co-located with `sdfFontBuilder`'s `Cache.set` call site that uses the
 * exact same shape.
 */
export function clearMsdfFontEntry(family: string, weight: number, italic: boolean): void {
  const slant = italic ? 'italic' : 'normal';
  const cacheKey = `${family}-${weight}-${slant}-MSDF-bitmap`;
  if (Cache.has(cacheKey)) Cache.remove(cacheKey);
  unregisterMsdfFont(family, weight, italic);
}
