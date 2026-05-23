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
 */

export interface RegisteredFont {
  family: string;
  hash: string;
  typeface: Typeface; // CanvasKit Typeface from MakeTypefaceFromData
  fontFace: FontFace; // browser FontFace via document.fonts.add
  buffer: ArrayBuffer; // kept for re-registration on CanvasKit reload
}

// Module-level singleton, mirrors the loader's pattern. Process-wide; tests
// must `vi.resetModules()` (or call `clearFontRegistry`) between cases.
const registry = new Map<string, RegisteredFont>();

/**
 * Register a font binary under `family`.
 *
 * - Returns the deterministic hash for this buffer.
 * - Same `(family, buffer)` already registered → returns the cached hash,
 *   no FontFace re-add and no Typeface re-build.
 * - Same `family`, different buffer → tears down the previous entry
 *   (`document.fonts.delete` + `typeface.delete()`) before registering
 *   the new one. The hash rotates so atlas entries keyed on the old hash
 *   age out of the LRU naturally.
 */
export async function registerFont(family: string, buffer: ArrayBuffer): Promise<string> {
  const hash = await sha256Hex(buffer);

  const existing = registry.get(family);
  if (existing && existing.hash === hash) {
    return existing.hash;
  }
  if (existing) {
    teardown(existing);
    registry.delete(family);
  }

  const ck = await loadCanvasKit();
  const typeface = ck.Typeface.MakeTypefaceFromData(buffer);
  if (!typeface) {
    throw new Error(`Failed to create Skia Typeface for font family "${family}" (MakeTypefaceFromData returned null)`);
  }

  const fontFace = await registerBrowserFontFace(family, buffer);

  registry.set(family, { family, hash, typeface, fontFace, buffer });
  return hash;
}

export function getFontHash(family: string): string | null {
  return registry.get(family)?.hash ?? null;
}

export function getRegistered(family: string): RegisteredFont | null {
  return registry.get(family) ?? null;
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
}

// ---------- internals ----------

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

async function registerBrowserFontFace(family: string, buffer: ArrayBuffer): Promise<FontFace> {
  // The browser API isn't available in every test environment — jsdom doesn't
  // implement FontFace by default. Fall back to a stub FontFace so the Skia
  // side stays registered. Production code paths run in a real browser where
  // these globals exist.
  const FontFaceCtor = (globalThis as { FontFace?: typeof FontFace }).FontFace;
  const fonts = (globalThis as { document?: { fonts?: { add?: (f: FontFace) => void } } }).document?.fonts;
  if (!FontFaceCtor || !fonts || typeof fonts.add !== 'function') {
    return makeStubFontFace(family);
  }
  const fontFace = new FontFaceCtor(family, buffer);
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
