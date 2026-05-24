import type { BitmapFont } from 'pixi.js';

export interface SdfFontKey {
  fontHash: string;
  weight: number;
  italic: boolean;
  axesKey: string;
}

export interface SdfBitmapFontStore {
  get(key: SdfFontKey): BitmapFont | null;
  set(key: SdfFontKey, font: BitmapFont): void;
  destroy(): void;
}

function keyToStr(k: SdfFontKey): string {
  return `${k.fontHash}|${k.weight}|${k.italic ? 'italic' : 'normal'}|${k.axesKey}`;
}

/**
 * In-memory LRU registry of dynamic BitmapFonts (one per (font, weight, italic,
 * axes) tuple). Evicts the least-recently-used entry when `maxEntries` is hit.
 *
 * The associated GPU resources (atlas pages, BitmapFont metadata) are released
 * via `font.destroy()` on eviction.
 *
 * `maxEntries` default tuned for the SDF cost model from the architecture doc:
 * SDF tile regeneration is 5-15× more expensive than bitmap rasterization,
 * so we want a generous cache. 32 entries ≈ 8 fonts × 4 (weight × italic)
 * combinations, plenty for typical sessions.
 */
export function createSdfBitmapFontStore(opts: { maxEntries?: number } = {}): SdfBitmapFontStore {
  const max = opts.maxEntries ?? 32;
  // Map preserves insertion order — re-insert on touch to track recency.
  const cache = new Map<string, BitmapFont>();

  return {
    get(key) {
      const str = keyToStr(key);
      const font = cache.get(str);
      if (!font) return null;
      // Promote: delete + re-set moves to end (MRU).
      cache.delete(str);
      cache.set(str, font);
      return font;
    },
    set(key, font) {
      const str = keyToStr(key);
      if (cache.has(str)) {
        cache.delete(str);
      } else if (cache.size >= max) {
        // Evict oldest.
        const oldestKey = cache.keys().next().value as string | undefined;
        if (oldestKey !== undefined) {
          const oldestFont = cache.get(oldestKey)!;
          cache.delete(oldestKey);
          try {
            (oldestFont as any).destroy?.();
          } catch {
            /* non-fatal */
          }
        }
      }
      cache.set(str, font);
    },
    destroy() {
      for (const font of cache.values()) {
        try {
          (font as any).destroy?.();
        } catch {
          /* non-fatal */
        }
      }
      cache.clear();
    },
  };
}
