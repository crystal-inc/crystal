import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';

type FakeFontFace = {
  family: string;
  source: ArrayBuffer;
  descriptors: { weight?: string; style?: string; unicodeRange?: string } | undefined;
  load: ReturnType<typeof vi.fn>;
};

// Inter Variable TTF — canonical copy lives with the shared product assets.
// Used so the hb.Font handed to coverageCheck has a real cmap we can probe
// for known glyphs.
const INTER_TTF_PATH = join(
  __dirname,
  '../../../../../../packages/client/product/src/assets/fonts/InterVariable.ttf',
);
let interTtfBuffer: ArrayBuffer | null = null;
function loadInterTtf(): ArrayBuffer {
  if (!interTtfBuffer) {
    const data = readFileSync(INTER_TTF_PATH);
    interTtfBuffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  }
  return interTtfBuffer.slice(0);
}

async function importRegistry() {
  return import('../../../../src/shapes/text/harfbuzzjs/fontRegistry');
}

async function importCoverageCheck() {
  return import('../../../../src/shapes/text/harfbuzzjs/coverageCheck');
}

async function importLoader() {
  return import('../../../../src/shapes/text/harfbuzzjs/loader');
}

describe('harfbuzzjs coverageCheck', () => {
  // The first import transforms the registry's whole module graph (the engine
  // subpaths it reads), ~4 s on a loaded machine; every later import after
  // `vi.resetModules()` reuses that transform (~0.3 s). Pay it once here,
  // under its own budget, rather than inside the first test's 5 s.
  beforeAll(async () => {
    await importRegistry();
  }, 60_000);

  beforeEach(() => {
    vi.resetModules();

    const fontFaceCtor = vi.fn(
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
    const documentFontsAdd = vi.fn();
    const documentFontsDelete = vi.fn();

    vi.stubGlobal('FontFace', fontFaceCtor);
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { add: documentFontsAdd, delete: documentFontsDelete },
    });
  });

  it('checkCodepointsCovered returns true for codepoints Inter covers and false for uncovered ones', async () => {
    const { registerFont, getRegistered } = await importRegistry();
    const { checkCodepointsCovered } = await importCoverageCheck();
    await registerFont('Inter', loadInterTtf(), { weight: 400 });
    const entry = getRegistered('Inter', 400, false);
    expect(entry).not.toBeNull();

    // 'H' (0x48) — Latin basic, definitely covered.
    // 'A' (0x41) — covered.
    // '中' (0x4E2D) — CJK Unified, NOT in Inter's cmap.
    const result = checkCodepointsCovered(entry!.font, [0x48, 0x41, 0x4e2d]);
    expect(result).toHaveLength(3);
    expect(result[0]).toBe(true); // 'H'
    expect(result[1]).toBe(true); // 'A'
    expect(result[2]).toBe(false); // '中'
  });

  it('isCodepointCoveredByFont returns null when HarfBuzz has not loaded yet', async () => {
    // Construct a placeholder hb.Font object without going through the
    // loader (so `getHarfBuzz()` still returns null). The function should
    // short-circuit on the null check before touching the font.
    const { isCodepointCoveredByFont } = await importCoverageCheck();
    const fakeFont = {} as Parameters<typeof isCodepointCoveredByFont>[0];
    expect(isCodepointCoveredByFont(fakeFont, 0x41)).toBeNull();
  });

  it('checkCodepointsCovered returns array of null when HarfBuzz has not loaded yet', async () => {
    const { checkCodepointsCovered } = await importCoverageCheck();
    const fakeFont = {} as Parameters<typeof checkCodepointsCovered>[0];
    const out = checkCodepointsCovered(fakeFont, [0x41, 0x42, 0x43]);
    expect(out).toEqual([null, null, null]);
  });

  it('memoizes lookups — second call does not re-issue nominalGlyph', async () => {
    const { registerFont, getRegistered } = await importRegistry();
    const { isCodepointCoveredByFont } = await importCoverageCheck();
    await registerFont('Inter', loadInterTtf(), { weight: 400 });
    const entry = getRegistered('Inter', 400, false);
    expect(entry).not.toBeNull();

    // Spy on nominalGlyph on the actual font instance. The first call hits
    // the real cmap, the second must hit the memo cache.
    const spy = vi.spyOn(entry!.font, 'nominalGlyph');

    const first = isCodepointCoveredByFont(entry!.font, 0x48); // 'H'
    expect(first).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);

    const second = isCodepointCoveredByFont(entry!.font, 0x48);
    expect(second).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1); // still 1 — memo hit
  });

  it('checkCodepointsCovered fast-path returns from cache when all codepoints already known', async () => {
    const { registerFont, getRegistered } = await importRegistry();
    const { checkCodepointsCovered } = await importCoverageCheck();
    await registerFont('Inter', loadInterTtf(), { weight: 400 });
    const entry = getRegistered('Inter', 400, false);
    expect(entry).not.toBeNull();

    // Prime the cache.
    checkCodepointsCovered(entry!.font, [0x48, 0x65, 0x6c, 0x6f]); // "Helo"
    const spy = vi.spyOn(entry!.font, 'nominalGlyph');

    // Second pass with the same codepoints — fast path takes over.
    const out = checkCodepointsCovered(entry!.font, [0x48, 0x65, 0x6c, 0x6f]);
    expect(out).toEqual([true, true, true, true]);
    expect(spy).not.toHaveBeenCalled();
  });

  it('isCodepointCoveredByFont returns boolean after loader resolves (sanity check loader integration)', async () => {
    // Ensure that loading hb makes the function flip from null to boolean.
    const { loadHarfBuzz } = await importLoader();
    const { isCodepointCoveredByFont } = await importCoverageCheck();
    const fakeFont = {} as Parameters<typeof isCodepointCoveredByFont>[0];
    // Cold: null.
    expect(isCodepointCoveredByFont(fakeFont, 0x41)).toBeNull();
    await loadHarfBuzz();
    // Warm with a fake font — the inner try will probably catch since
    // nominalGlyph isn't a function on `{}`. Test it returns a boolean,
    // not null.
    const result = isCodepointCoveredByFont(fakeFont, 0x41);
    expect(result === true || result === false).toBe(true);
  });
});

describe('glyphIdCovers', () => {
  it('treats a real glyph id (> 0) as covered; undefined (cmap miss) / 0 (.notdef) as not', async () => {
    const { glyphIdCovers } = await importCoverageCheck();
    expect(glyphIdCovers(5)).toBe(true);
    expect(glyphIdCovers(1)).toBe(true);
    expect(glyphIdCovers(0)).toBe(false);
    expect(glyphIdCovers(undefined)).toBe(false);
  });
});
