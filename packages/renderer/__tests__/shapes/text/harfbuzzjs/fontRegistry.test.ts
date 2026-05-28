import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';

type FakeFontFace = {
  family: string;
  source: ArrayBuffer;
  descriptors: { weight?: string; style?: string; unicodeRange?: string } | undefined;
  load: ReturnType<typeof vi.fn>;
};

let fontFaceCtor: ReturnType<typeof vi.fn>;
let documentFontsAdd: ReturnType<typeof vi.fn>;
let documentFontsDelete: ReturnType<typeof vi.fn>;

// Inter Variable TTF — canonical copy lives in apps/web/src/assets/fonts/.
// Loaded once for tests that need a valid OpenType buffer (e.g. asserting
// hb.Face reports a sensible upem). For pure registry-bookkeeping tests we
// use short synthetic buffers since HarfBuzz constructors don't validate.
const INTER_TTF_PATH = join(
  __dirname,
  '../../../../../../apps/web/src/assets/fonts/InterVariable.ttf',
);
let interTtfBuffer: ArrayBuffer | null = null;
function loadInterTtf(): ArrayBuffer {
  if (!interTtfBuffer) {
    const data = readFileSync(INTER_TTF_PATH);
    interTtfBuffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  }
  // Each test gets its own slice so SHA-256 is identical but the registry
  // doesn't accidentally share buffer-identity assumptions.
  return interTtfBuffer.slice(0);
}

async function importRegistry() {
  return import('../../../../src/shapes/text/harfbuzzjs/fontRegistry');
}

describe('harfbuzzjs Font registry', () => {
  beforeEach(() => {
    vi.resetModules();

    fontFaceCtor = vi.fn(
      (
        family: string,
        source: ArrayBuffer,
        descriptors?: { weight?: string; style?: string; unicodeRange?: string },
      ): FakeFontFace => ({
        family,
        source,
        descriptors,
        load: vi.fn().mockResolvedValue({ family }),
      }),
    );
    documentFontsAdd = vi.fn();
    documentFontsDelete = vi.fn();

    vi.stubGlobal('FontFace', fontFaceCtor);
    // jsdom already has a `document` global. Patch only the `fonts` slot so
    // the rest of the DOM stays intact for any other code under test.
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { add: documentFontsAdd, delete: documentFontsDelete },
    });
  });

  it('registers a font binary and returns deterministic hash', async () => {
    const { registerFont, getFontHash } = await importRegistry();
    const buf = new Uint8Array([0, 1, 2, 3]).buffer;
    const h1 = await registerFont('Inter', buf);
    const h2 = await registerFont('Inter', buf);
    expect(h1).toBe(h2);
    expect(getFontHash('Inter')).toBe(h1);
    // SHA-256 hex is 64 chars.
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });

  it('getRegistered returns the stored entry with face + font handles', async () => {
    const { registerFont, getRegistered } = await importRegistry();
    const buf = loadInterTtf();
    const hash = await registerFont('Inter', buf, { weight: 400 });
    const entry = getRegistered('Inter', 400, false);
    expect(entry).not.toBeNull();
    expect(entry!.hash).toBe(hash);
    expect(entry!.family).toBe('Inter');
    expect(entry!.weight).toBe(400);
    expect(entry!.italic).toBe(false);
    // Real Inter Variable TTF — hb.Face must report a non-zero upem (Inter is 2048).
    expect(entry!.face.upem).toBeGreaterThan(0);
    // hb.Font built from that face — cmap lookup for 'A' returns a glyph id.
    const glyphA = entry!.font.glyph(0x41);
    expect(typeof glyphA).toBe('number');
    expect(glyphA!).toBeGreaterThan(0);
  });

  it('getRegistered returns null for unregistered family', async () => {
    const { getRegistered } = await importRegistry();
    expect(getRegistered('Nonexistent')).toBeNull();
  });

  it('getRegistered returns canonical entry when both canonical and subsets are present', async () => {
    const { registerFont, getRegistered } = await importRegistry();
    // Canonical (no subsetTag).
    await registerFont('Inter', new Uint8Array([1]).buffer, { weight: 400 });
    // Lazy-fetched latin-ext subset.
    await registerFont('Inter', new Uint8Array([2]).buffer, {
      weight: 400,
      subsetTag: 'latin-ext',
      unicodeRange: 'U+0100-017F',
    });
    const canonical = getRegistered('Inter', 400, false);
    expect(canonical).not.toBeNull();
    expect(canonical!.subsetTag).toBeUndefined();
  });

  it('getRegisteredAllSubsets returns all entries in a slot', async () => {
    const { registerFont, getRegisteredAllSubsets } = await importRegistry();
    await registerFont('Inter', new Uint8Array([1]).buffer, { weight: 400 });
    await registerFont('Inter', new Uint8Array([2]).buffer, {
      weight: 400,
      subsetTag: 'latin-ext',
      unicodeRange: 'U+0100-017F',
    });
    await registerFont('Inter', new Uint8Array([3]).buffer, {
      weight: 400,
      subsetTag: 'cyrillic',
      unicodeRange: 'U+0400-04FF',
    });
    const all = getRegisteredAllSubsets('Inter', 400, false);
    expect(all).toHaveLength(3);
    const tags = all.map((e) => e.subsetTag ?? '<canonical>').sort();
    expect(tags).toEqual(['<canonical>', 'cyrillic', 'latin-ext']);
  });

  it('isCodepointCovered returns true for a codepoint in a registered subset', async () => {
    const { registerFont, isCodepointCovered } = await importRegistry();
    await registerFont('Inter', new Uint8Array([1]).buffer, { weight: 400 });
    await registerFont('Inter', new Uint8Array([2]).buffer, {
      weight: 400,
      subsetTag: 'latin-ext',
      unicodeRange: 'U+0100-017F',
    });
    // 'ą' = U+0105 — inside latin-ext range.
    expect(isCodepointCovered('Inter', 400, false, 0x0105)).toBe(true);
    // 'A' = U+0041 — outside latin-ext; canonical has no unicodeRanges so
    // returns false (canonical is treated as "unknown coverage" by design).
    expect(isCodepointCovered('Inter', 400, false, 0x0041)).toBe(false);
    // Unknown family — false.
    expect(isCodepointCovered('Roboto', 400, false, 0x0105)).toBe(false);
  });

  it('clearFontRegistry empties the registry', async () => {
    const { registerFont, clearFontRegistry, getFontHash, getAllRegistered } =
      await importRegistry();
    await registerFont('A', new Uint8Array([1]).buffer);
    await registerFont('B', new Uint8Array([2]).buffer);
    expect(getAllRegistered()).toHaveLength(2);

    clearFontRegistry();

    expect(documentFontsDelete).toHaveBeenCalledTimes(2);
    expect(getFontHash('A')).toBeNull();
    expect(getFontHash('B')).toBeNull();
    expect(getAllRegistered()).toEqual([]);
  });

  it('concurrent registerFont calls with same key + buffer coalesce (single FontFace add)', async () => {
    const { registerFont } = await importRegistry();
    const buf = new Uint8Array([5, 6, 7, 8]).buffer;
    const [h1, h2, h3] = await Promise.all([
      registerFont('Coalesce', buf, { weight: 400 }),
      registerFont('Coalesce', buf, { weight: 400 }),
      registerFont('Coalesce', buf, { weight: 400 }),
    ]);
    expect(h1).toBe(h2);
    expect(h2).toBe(h3);
    // FontFace constructor + document.fonts.add invoked exactly once despite
    // three concurrent callers — proves the in-flight coalescer.
    expect(fontFaceCtor).toHaveBeenCalledTimes(1);
    expect(documentFontsAdd).toHaveBeenCalledTimes(1);
  });

  it('different buffer for same (family, weight, italic) tears down previous entry', async () => {
    const { registerFont, getFontHash } = await importRegistry();
    const buf1 = new Uint8Array([1]).buffer;
    const buf2 = new Uint8Array([2]).buffer;
    const h1 = await registerFont('Replace', buf1, { weight: 400 });
    const firstFontFace = fontFaceCtor.mock.results[0]?.value as FakeFontFace;
    const h2 = await registerFont('Replace', buf2, { weight: 400 });
    expect(h1).not.toBe(h2);
    expect(getFontHash('Replace', 400)).toBe(h2);
    // The previous FontFace was removed from document.fonts as part of the
    // teardown.
    expect(documentFontsDelete).toHaveBeenCalledWith(firstFontFace);
    expect(fontFaceCtor).toHaveBeenCalledTimes(2);
  });

  it('FontFace receives unicodeRange descriptor when subsetTag provided', async () => {
    const { registerFont } = await importRegistry();
    await registerFont('Inter', new Uint8Array([9]).buffer, {
      weight: 400,
      subsetTag: 'cyrillic',
      unicodeRange: 'U+0400-04FF',
    });
    const lastCall = fontFaceCtor.mock.calls[fontFaceCtor.mock.calls.length - 1]!;
    const descriptors = lastCall[2] as { unicodeRange?: string };
    expect(descriptors.unicodeRange).toBe('U+0400-04FF');
  });

  it('LRU evicts the oldest slot once the cap is exceeded + deletes the FontFace from document.fonts', async () => {
    const {
      registerFont,
      getFontHash,
      FONT_REGISTRY_LRU_CAP,
    } = await importRegistry();

    // Register one MORE slot than the cap allows; each slot uses a unique
    // family so they don't collapse into one entry.
    const overflow = FONT_REGISTRY_LRU_CAP + 1;
    const evictedFontFaces = documentFontsDelete.mock.calls;
    expect(evictedFontFaces.length).toBe(0);

    for (let i = 0; i < overflow; i++) {
      await registerFont(`Family${i}`, new Uint8Array([i & 0xff]).buffer, { weight: 400 });
    }

    // The first family is evicted; the rest remain.
    expect(getFontHash('Family0')).toBeNull();
    expect(getFontHash(`Family${overflow - 1}`)).not.toBeNull();
    // document.fonts.delete fired exactly once — for the evicted FontFace.
    expect(documentFontsDelete).toHaveBeenCalledTimes(1);
    const deletedFace = documentFontsDelete.mock.calls[0]![0] as FakeFontFace;
    expect(deletedFace.family).toBe('Family0');
  });

  it('LRU promotes a slot to MRU on read so a touched slot survives further inserts', async () => {
    const { registerFont, getFontHash, FONT_REGISTRY_LRU_CAP } = await importRegistry();
    // Insert exactly cap slots so the next insert would normally evict slot 0.
    for (let i = 0; i < FONT_REGISTRY_LRU_CAP; i++) {
      await registerFont(`Family${i}`, new Uint8Array([i & 0xff]).buffer, { weight: 400 });
    }
    // Touch slot 0 — it should now be MRU.
    expect(getFontHash('Family0')).not.toBeNull();
    // Insert one more — slot 1 (the new oldest) is evicted, NOT slot 0.
    await registerFont('FamilyNew', new Uint8Array([0xff]).buffer, { weight: 400 });
    expect(getFontHash('Family0')).not.toBeNull();
    expect(getFontHash('Family1')).toBeNull();
  });
});
