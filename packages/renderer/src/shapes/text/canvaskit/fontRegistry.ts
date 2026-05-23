import type { Typeface } from 'canvaskit-wasm';
import { loadCanvasKit } from './loader';

/**
 * Shared registration of a font binary across two engines:
 *   - the browser FontFace API (`document.fonts`) — needed so DOM measurement
 *     and any contenteditable PM overlay use the same metrics as the canvas;
 *   - the CanvasKit Skia `Typeface` — needed so glyph rasterization, shaping,
 *     and the atlas all key off the exact same outlines.
 *
 * Both registrations come from a single ArrayBuffer source so the two engines
 * can't drift. The deterministic SHA-256 hash of the buffer is what the atlas
 * uses as its `fontHash` cache key — re-registering the same buffer is a
 * no-op, and replacing a family with a different buffer rotates the hash so
 * downstream caches naturally invalidate.
 *
 * Keying: entries are keyed by `(family, weight, italic)` — registering
 * `('Inter', regular)` does NOT replace `('Inter', bold)`. Lookups can ask
 * for a specific weight + italic combo, or use `getNearestRegistered` which
 * applies the CSS Fonts Module Level 4 weight-selection algorithm to find
 * the closest available match within the family.
 */

export interface RegisteredFont {
  family: string;
  weight: number; // 100–900
  italic: boolean;
  hash: string;
  typeface: Typeface; // CanvasKit Typeface from MakeTypefaceFromData
  fontFace: FontFace; // browser FontFace via document.fonts.add
  buffer: ArrayBuffer; // kept for re-registration on CanvasKit reload
}

export interface RegisterFontOptions {
  /** CSS numeric weight (100–900). Defaults to 400. */
  weight?: number;
  /** Whether this binary is the italic face. Defaults to false. */
  italic?: boolean;
}

// Module-level singleton, mirrors the loader's pattern. Process-wide; tests
// must `vi.resetModules()` (or call `clearFontRegistry`) between cases.
//
// Map key shape: `${family}|${weight}|${'italic' | 'normal'}` — see `keyOf`.
const registry = new Map<string, RegisteredFont>();

// Idempotency cache for concurrent `registerFont` calls under the same key +
// buffer. Without it, two parallel calls both pass the "exists?" check, both
// await `MakeTypefaceFromData`, and the second overwrites the first — the
// first Typeface handle is leaked (no `delete()`) since the registry entry
// pointing at it gets replaced. Keyed by `${mapKey}|${hash}` so a same-key /
// different-buffer pair still races to teardown the existing entry once.
const inFlight = new Map<string, Promise<string>>();

// `waitForFirstFont()` returns a promise that resolves when the registry has
// AT LEAST one entry. Used by the renderer to gate text-shaping until the
// host app has finished bootstrapping its bundled fonts — without it, the
// first `recompute()` after engine init races the font-fetch and Skia shapes
// against an empty font provider, returning zero glyphs (silent blank text).
let firstFontResolve: (() => void) | null = null;
let firstFontPromise: Promise<void> = new Promise((resolve) => {
  firstFontResolve = resolve;
});
function markFirstFontReady(): void {
  if (firstFontResolve) {
    firstFontResolve();
    firstFontResolve = null;
  }
}

const teardownListeners = new Set<() => void>();

/**
 * Subscribe to registry-wide teardown (e.g. `clearFontRegistry()`). The shape
 * cache in `skiaRunShape.ts` registers here so it drops cached glyph IDs when
 * a font binary is swapped (re-registered with different bytes) — the cached
 * advances would otherwise still reference outlines from before the swap.
 */
export function onFontRegistryCleared(listener: () => void): () => void {
  teardownListeners.add(listener);
  return () => {
    teardownListeners.delete(listener);
  };
}

/**
 * Resolves once at least one font is registered. Awaitable as many times as
 * needed — already-resolved if the registry is non-empty at call time.
 */
export function waitForFirstFont(): Promise<void> {
  if (registry.size > 0) return Promise.resolve();
  return firstFontPromise;
}

function keyOf(family: string, weight: number, italic: boolean): string {
  return `${family}|${weight}|${italic ? 'italic' : 'normal'}`;
}

const DEFAULT_WEIGHT = 400;
const DEFAULT_ITALIC = false;

/**
 * Register a font binary under `(family, weight, italic)`.
 *
 * - Returns the deterministic hash for this buffer.
 * - Same `(family, weight, italic, buffer)` already registered → returns the
 *   cached hash, no FontFace re-add and no Typeface re-build.
 * - Same `(family, weight, italic)`, different buffer → tears down the
 *   previous entry (`document.fonts.delete` + `typeface.delete()`) before
 *   registering the new one. The hash rotates so atlas entries keyed on the
 *   old hash age out of the LRU naturally.
 * - Different `(family, weight, italic)` triplet → a new entry; existing
 *   entries for the same family but other weights / italic remain intact.
 */
export async function registerFont(
  family: string,
  buffer: ArrayBuffer,
  options: RegisterFontOptions = {},
): Promise<string> {
  const weight = options.weight ?? DEFAULT_WEIGHT;
  const italic = options.italic ?? DEFAULT_ITALIC;
  const hash = await sha256Hex(buffer);

  const mapKey = keyOf(family, weight, italic);
  const inflightKey = `${mapKey}|${hash}`;

  // Fast path: already registered with this exact buffer. Cheap to return
  // before grabbing the in-flight slot.
  const existing = registry.get(mapKey);
  if (existing && existing.hash === hash) {
    return existing.hash;
  }

  // Coalesce concurrent same-key + same-buffer registrations onto a single
  // promise. Without this, two callers would each build a Typeface and the
  // second would orphan the first.
  const pending = inFlight.get(inflightKey);
  if (pending) return pending;

  const work = (async (): Promise<string> => {
    try {
      // Re-read existing inside the work fn — a different-buffer caller may
      // have already torn down the previous entry between our outer read and
      // this point. Always tear down what's currently in the map for `mapKey`
      // if its hash doesn't match the buffer we're about to register.
      const current = registry.get(mapKey);
      if (current && current.hash !== hash) {
        teardown(current);
        registry.delete(mapKey);
      } else if (current && current.hash === hash) {
        // Another in-flight call landed first.
        return current.hash;
      }

      const ck = await loadCanvasKit();
      const typeface = ck.Typeface.MakeTypefaceFromData(buffer);
      if (!typeface) {
        throw new Error(
          `Failed to create Skia Typeface for font family "${family}" weight=${weight} italic=${italic} (MakeTypefaceFromData returned null)`,
        );
      }

      let fontFace: FontFace;
      try {
        fontFace = await registerBrowserFontFace(family, buffer, weight, italic);
      } catch (e) {
        // If the browser-side registration throws AFTER the Skia Typeface was
        // created, the Typeface would otherwise leak (no registry entry ever
        // owns it). Release the Skia handle before re-throwing.
        try {
          typeface.delete?.();
        } catch {
          // Already deleted or stub without delete — non-fatal.
        }
        throw e;
      }

      registry.set(mapKey, {
        family,
        weight,
        italic,
        hash,
        typeface,
        fontFace,
        buffer,
      });
      markFirstFontReady();
      return hash;
    } finally {
      inFlight.delete(inflightKey);
    }
  })();

  inFlight.set(inflightKey, work);
  return work;
}

export function getFontHash(
  family: string,
  weight: number = DEFAULT_WEIGHT,
  italic: boolean = DEFAULT_ITALIC,
): string | null {
  return registry.get(keyOf(family, weight, italic))?.hash ?? null;
}

export function getRegistered(
  family: string,
  weight: number = DEFAULT_WEIGHT,
  italic: boolean = DEFAULT_ITALIC,
): RegisteredFont | null {
  return registry.get(keyOf(family, weight, italic)) ?? null;
}

/**
 * Find the closest registered entry for `(family, weight, italic)` using the
 * CSS Fonts Module Level 4 font-matching algorithm:
 *
 *   - Exact `(family, weight, italic)` match wins.
 *   - If `italic` was requested but no italic face exists at that weight,
 *     fall back to the non-italic face at the same weight.
 *   - For weight selection, use the CSS Fonts L4 directional walk:
 *       • target weight ≤ 500 — try DOWN to 400, then UP from 401;
 *       • target weight ≥ 600 — try UP, then DOWN.
 *     (The 401–499 sub-range still falls back DOWN first per the spec.)
 *   - If no italic face exists for any weight in the family, fall back to a
 *     non-italic face of the same family.
 *
 * Returns null when no entry exists for the family at all.
 */
export function getNearestRegistered(
  family: string,
  weight: number = DEFAULT_WEIGHT,
  italic: boolean = DEFAULT_ITALIC,
): RegisteredFont | null {
  // Exact match first.
  const exact = registry.get(keyOf(family, weight, italic));
  if (exact) return exact;

  const sameSlant = getAllRegistered().filter((r) => r.family === family && r.italic === italic);
  if (sameSlant.length > 0) {
    return pickByCssWeightAlgorithm(sameSlant, weight);
  }

  // Italic was requested but none registered — fall back to non-italic of the
  // same family per CSS Fonts L4 ("matching font face" step).
  if (italic) {
    const nonItalic = getAllRegistered().filter((r) => r.family === family && !r.italic);
    if (nonItalic.length > 0) {
      return pickByCssWeightAlgorithm(nonItalic, weight);
    }
  }

  return null;
}

export function getAllRegistered(): readonly RegisteredFont[] {
  return Array.from(registry.values());
}

/**
 * Tear down every registered font. Used by tests and by future
 * "workspace close" hooks. Removes the FontFace from `document.fonts` and
 * calls `typeface.delete()` to release the Skia handle, then clears the map.
 */
export function clearFontRegistry(): void {
  for (const entry of registry.values()) {
    teardown(entry);
  }
  registry.clear();
  // Drop any in-flight registration slots so a subsequent `registerFont` for
  // the same key actually re-runs instead of returning the prior (stale)
  // promise.
  inFlight.clear();
  // Reset the wait barrier so callers awaiting `waitForFirstFont` after a
  // teardown still see "no fonts yet" rather than the previously-resolved
  // sentinel.
  firstFontPromise = new Promise((resolve) => {
    firstFontResolve = resolve;
  });
  // Notify downstream caches (e.g. the per-run shape cache in
  // `skiaRunShape.ts`) that they may now reference stale typeface handles.
  for (const listener of teardownListeners) {
    try {
      listener();
    } catch (e) {
      console.warn('fontRegistry teardown listener threw', e);
    }
  }
}

// ---------- internals ----------

/**
 * CSS Fonts Module Level 4 weight selection within a single family + slant.
 * The pool is assumed non-empty (callers guard).
 *
 *   - target 400 ↔ prefer 400 then 500; else search DOWN from 400 to 100,
 *     then UP from 500 to 900.
 *   - target 500 ↔ prefer 500 then 400; else search DOWN from 400 to 100,
 *     then UP from 500 to 900.
 *   - target ≤ 500 (general): search DOWN to 100, then UP from target+1.
 *   - target ≥ 600: search UP to 900, then DOWN from target-1.
 *
 * We implement this as a sort over `(directionalDistance, fallbackDistance)`
 * tuples — same outcome, simpler code:
 *   - "preferred direction first" → bias the comparator so candidates in the
 *     preferred direction sort before candidates in the wrong direction at
 *     the same absolute distance.
 */
function pickByCssWeightAlgorithm(
  pool: readonly RegisteredFont[],
  target: number,
): RegisteredFont {
  // CSS Fonts L4 special cases for 400 and 500: search the OTHER one first
  // before falling back to the directional walk.
  if (target === DEFAULT_WEIGHT) {
    const w400 = pool.find((r) => r.weight === DEFAULT_WEIGHT);
    if (w400) return w400;
    const w500 = pool.find((r) => r.weight === 500);
    if (w500) return w500;
  } else if (target === 500) {
    const w500 = pool.find((r) => r.weight === 500);
    if (w500) return w500;
    const w400 = pool.find((r) => r.weight === DEFAULT_WEIGHT);
    if (w400) return w400;
  }

  const preferLower = target <= 500;
  // Sort copy so we never mutate the caller's array.
  const sorted = [...pool].sort((a, b) => {
    const aPreferred = preferLower ? a.weight <= target : a.weight >= target;
    const bPreferred = preferLower ? b.weight <= target : b.weight >= target;
    // Candidates in the preferred direction come first.
    if (aPreferred !== bPreferred) return aPreferred ? -1 : 1;
    // Within the same direction, the closest weight wins.
    const da = Math.abs(a.weight - target);
    const db = Math.abs(b.weight - target);
    if (da !== db) return da - db;
    // Final tie-break: lower weights for ≤500 targets, higher for ≥600.
    return preferLower ? a.weight - b.weight : b.weight - a.weight;
  });
  return sorted[0]!;
}

function teardown(entry: RegisteredFont): void {
  try {
    const fonts = (globalThis as { document?: { fonts?: { delete?: (f: FontFace) => void } } }).document?.fonts;
    fonts?.delete?.(entry.fontFace);
  } catch {
    // Browser API absent or threw — non-fatal.
  }
  try {
    entry.typeface.delete?.();
  } catch {
    // Typeface already deleted or stub without delete — non-fatal.
  }
}

async function registerBrowserFontFace(
  family: string,
  buffer: ArrayBuffer,
  weight: number,
  italic: boolean,
): Promise<FontFace> {
  // The browser API isn't available in every test environment — jsdom doesn't
  // implement FontFace by default. Fall back to a stub FontFace so the Skia
  // side stays registered. Production code paths run in a real browser where
  // these globals exist.
  const FontFaceCtor = (globalThis as { FontFace?: typeof FontFace }).FontFace;
  const fonts = (globalThis as { document?: { fonts?: { add?: (f: FontFace) => void } } }).document?.fonts;
  if (!FontFaceCtor || !fonts || typeof fonts.add !== 'function') {
    return makeStubFontFace(family);
  }
  // The browser FontFace API supports per-(family, weight, style) descriptors
  // so DOM measurement can resolve the right face when CSS asks for a given
  // weight. This mirrors what Skia does on the Typeface side and keeps the
  // two engines in lockstep.
  const fontFace = new FontFaceCtor(family, buffer, {
    weight: String(weight),
    style: italic ? 'italic' : 'normal',
  });
  await fontFace.load();
  fonts.add(fontFace);
  return fontFace;
}

function makeStubFontFace(family: string): FontFace {
  // Just enough surface to satisfy `RegisteredFont.fontFace` and the cleanup
  // path. Never touched at runtime when the browser API is present.
  return { family } as unknown as FontFace;
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const subtle = (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto SubtleCrypto.digest is not available in this environment');
  }
  const digest = await subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i] ?? 0;
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}
