import { describe, it, expect, beforeEach, vi } from 'vitest';

import type { FontManifest } from '../../../../src/shapes/text/fonts/manifest';

type FakeFontFace = { family: string; load: ReturnType<typeof vi.fn> };

let fontFaceCtor: ReturnType<typeof vi.fn>;
let documentFontsAdd: ReturnType<typeof vi.fn>;
let documentFontsDelete: ReturnType<typeof vi.fn>;
let loadCachedFontBinaryMock: ReturnType<typeof vi.fn>;
let persistFontMock: ReturnType<typeof vi.fn>;
let touchFontMock: ReturnType<typeof vi.fn>;

async function importLoader() {
  return import('../../../../src/shapes/text/fonts/fontLoader');
}

/**
 * Phase 3 / Task 6 — verifies that expanding `EAGER_SUBSETS` from the original
 * two-subset list (latin + latin-ext) to seven (latin, latin-ext, cyrillic,
 * cyrillic-ext, vietnamese, greek, greek-ext) actually fans out a parallel
 * binary fetch for every subset the family ships, while leaving non-shipped
 * subsets alone (so display fonts that don't ship Greek don't 404).
 */
describe('fontLoader EAGER_SUBSETS fan-out', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock('../../../../src/shapes/text/fonts/fontPersistence');

    loadCachedFontBinaryMock = vi.fn().mockResolvedValue(null);
    persistFontMock = vi.fn().mockResolvedValue(undefined);
    touchFontMock = vi.fn().mockResolvedValue(undefined);
    vi.doMock('../../../../src/shapes/text/fonts/fontPersistence', () => ({
      loadCachedFontBinary: loadCachedFontBinaryMock,
      persistFont: persistFontMock,
      touchFont: touchFontMock,
    }));

    fontFaceCtor = vi.fn(
      (family: string): FakeFontFace => ({
        family,
        load: vi.fn().mockResolvedValue({ family }),
      }),
    );
    documentFontsAdd = vi.fn();
    documentFontsDelete = vi.fn();

    vi.stubGlobal('FontFace', fontFaceCtor);
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { add: documentFontsAdd, delete: documentFontsDelete },
    });
  });

  it('fetches all 7 eager subsets when font ships them (Roboto-style)', async () => {
    const { createFontLoader } = await importLoader();

    const binaryFetcher = vi.fn(
      async () => new Uint8Array([1, 2, 3]).buffer as ArrayBuffer,
    );
    const textFetcher = vi.fn(async () =>
      JSON.stringify({
        subsets: [
          'latin',
          'latin-ext',
          'cyrillic',
          'cyrillic-ext',
          'vietnamese',
          'greek',
          'greek-ext',
        ],
        unicodeRange: {
          'latin': 'U+0000-00FF',
          'latin-ext': 'U+0100-024F',
          'cyrillic': 'U+0400-04FF',
          'cyrillic-ext': 'U+0500-052F',
          'vietnamese': 'U+1EA0-1EF9',
          'greek': 'U+0370-03FF',
          'greek-ext': 'U+1F00-1FFF',
        },
      }),
    );

    const manifest: FontManifest = {
      version: 'test',
      entries: [
        {
          family: 'Roboto',
          weights: [400],
          hasItalic: false,
          variable: false,
          urlType: 'fontsource-api',
          urlTemplate: 'https://api.fontsource.org/v1/fonts/roboto',
          subsetUrlTemplate:
            'https://cdn.jsdelivr.net/fontsource/fonts/roboto@latest/{subset}-{weight}-{style}.ttf',
          approxBytes: 100_000,
        },
      ],
    };

    const loader = createFontLoader({
      manifest,
      fetcher: binaryFetcher,
      textFetcher,
    });
    await loader.ensureFontLoaded('Roboto', 400, false);

    const fetchedUrls = (binaryFetcher.mock.calls as unknown as Array<[string]>).map(
      (c) => c[0],
    );
    // Each of the 7 subsets has at least one binary fetch
    for (const subset of [
      'latin',
      'latin-ext',
      'cyrillic',
      'cyrillic-ext',
      'vietnamese',
      'greek',
      'greek-ext',
    ]) {
      expect(
        fetchedUrls.some((url) => url.includes(`${subset}-400-normal.ttf`)),
        `expected fetch for ${subset} subset`,
      ).toBe(true);
    }
  });

  it('skips subsets the font does NOT ship (Lobster-style, no Greek)', async () => {
    const { createFontLoader } = await importLoader();

    const binaryFetcher = vi.fn(
      async () => new Uint8Array([1, 2, 3]).buffer as ArrayBuffer,
    );
    const textFetcher = vi.fn(async () =>
      JSON.stringify({
        // Display font — only latin + latin-ext available
        subsets: ['latin', 'latin-ext'],
        unicodeRange: {
          'latin': 'U+0000-00FF',
          'latin-ext': 'U+0100-024F',
        },
      }),
    );

    const manifest: FontManifest = {
      version: 'test',
      entries: [
        {
          family: 'Lobster',
          weights: [400],
          hasItalic: false,
          variable: false,
          urlType: 'fontsource-api',
          urlTemplate: 'https://api.fontsource.org/v1/fonts/lobster',
          subsetUrlTemplate:
            'https://cdn.jsdelivr.net/fontsource/fonts/lobster@latest/{subset}-{weight}-{style}.ttf',
          approxBytes: 50_000,
        },
      ],
    };

    const loader = createFontLoader({
      manifest,
      fetcher: binaryFetcher,
      textFetcher,
    });
    await loader.ensureFontLoaded('Lobster', 400, false);

    // Only 2 binary fetches (Lobster doesn't ship cyrillic/greek/etc.).
    // No 404 because we filter against meta.subsets, not iterate the EAGER list.
    expect(binaryFetcher).toHaveBeenCalledTimes(2);
  });
});
