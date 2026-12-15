import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
// Pure, stateless: imported directly from its leaf home (fontLoader no longer
// re-exports it; the re-export existed only for this test).
import { rangesCover } from '../../../../src/shapes/text/harfbuzzjs/unicodeRange';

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

async function importManifest() {
  return import('./_sampleManifest');
}

describe('FontLoader subset helpers', () => {
  let helpers: Awaited<ReturnType<typeof importLoader>>;

  beforeAll(async () => {
    vi.doUnmock('../../../../src/shapes/text/fonts/fontPersistence');
    helpers = await importLoader();
  });

  afterAll(() => {
    vi.resetModules();
  });

  it('builds Fontsource subset URLs and defaults a missing range to full Unicode', () => {
    const { buildSubsetsFromFontsourceMeta } = helpers;
    const out = buildSubsetsFromFontsourceMeta(
      {
        subsets: ['latin', 'latin-ext', 'cyrillic'],
        unicodeRange: {
          latin: 'U+0000-00FF',
          'latin-ext': 'U+0100-024F',
          cyrillic: 'U+0400-045F',
        },
      },
      'https://cdn/{subset}-{weight}-{style}.ttf',
      700,
      true,
    );
    expect(out).toHaveLength(3);
    expect(out[0]).toEqual({
      url: 'https://cdn/latin-700-italic.ttf',
      unicodeRange: 'U+0000-00FF',
      subsetLabel: 'latin',
    });
    expect(out[2]).toEqual({
      url: 'https://cdn/cyrillic-700-italic.ttf',
      unicodeRange: 'U+0400-045F',
      subsetLabel: 'cyrillic',
    });

    const defaultRange = buildSubsetsFromFontsourceMeta(
      { subsets: ['math'] }, // no unicodeRange map provided
      'https://cdn/{subset}-{weight}-{style}.ttf',
      400,
      false,
    );
    expect(defaultRange).toEqual([
      {
        url: 'https://cdn/math-400-normal.ttf',
        unicodeRange: 'U+0-10FFFF',
        subsetLabel: 'math',
      },
    ]);
  });

  it('keeps labeled and unlabeled CSS faces distinct, including after a long range', () => {
    const { extractAllSubsets } = helpers;
    const longRange = Array.from(
      { length: 200 },
      (_, i) =>
        `U+${(0x100 + i * 16).toString(16).padStart(4, '0')}-${(0x100 + i * 16 + 15).toString(16).padStart(4, '0')}`,
    ).join(', ');
    expect(longRange.length).toBeGreaterThan(1000);
    const css = `
      /* cyrillic */
      @font-face {
        font-family: 'Roboto';
        src: url(https://cdn/cyrillic.woff2) format('woff2');
        unicode-range: U+0301, U+0400-045F;
      }
      /* latin-ext */
      @font-face {
        font-family: 'Roboto';
        src: url(https://cdn/latin-ext.woff2) format('woff2');
        unicode-range: U+0100-02BA, U+1E00-1EFF;
      }
      /* latin */
      @font-face {
        font-family: 'Roboto';
        src: url(https://cdn/latin.woff2) format('woff2');
        unicode-range: U+0000-00FF, U+0131;
      }
      /* japanese */
      @font-face {
        src: url(https://cdn/japanese.woff2);
        unicode-range: ${longRange};
      }
      @font-face {
        src: url(https://x/unlabeled.woff2);
        unicode-range: U+0000-007F;
      }
    `;
    const subsets = extractAllSubsets(css);
    expect(subsets).toHaveLength(5);
    expect(subsets[0]?.subsetLabel).toBe('cyrillic');
    expect(subsets[0]?.url).toBe('https://cdn/cyrillic.woff2');
    expect(subsets[1]?.subsetLabel).toBe('latin-ext');
    expect(subsets[2]?.subsetLabel).toBe('latin');
    expect(subsets[3]).toMatchObject({
      subsetLabel: 'japanese',
      url: 'https://cdn/japanese.woff2',
    });
    expect(subsets[4]?.subsetLabel).toMatch(/^subset-/);
    expect(subsets[4]?.url).toBe('https://x/unlabeled.woff2');
  });

  it('parseUnicodeRange handles single codepoints, ranges, wildcards, comma lists', () => {
    const { parseUnicodeRange } = helpers;
    // Single codepoint
    expect(parseUnicodeRange('U+0041')).toEqual([[0x41, 0x41]]);
    // Range
    expect(parseUnicodeRange('U+0000-007F')).toEqual([[0, 0x7f]]);
    // Wildcard
    expect(parseUnicodeRange('U+25??')).toEqual([[0x2500, 0x25ff]]);
    // Comma list
    const ranges = parseUnicodeRange('U+0100-017F, U+1E00-1EFF');
    expect(ranges).toHaveLength(2);
    expect(rangesCover(ranges, 0x0150)).toBe(true); // Ő (Polish/Hungarian)
    expect(rangesCover(ranges, 0x1e00)).toBe(true);
    expect(rangesCover(ranges, 0x0050)).toBe(false); // P (in basic Latin, not these ranges)

    // latin-ext range from real Google Fonts CSS (Roboto)
    const polishRanges = parseUnicodeRange(
      'U+0100-02BA, U+02BD-02C5, U+1D00-1DBF',
    );
    expect(rangesCover(polishRanges, 0x0105)).toBe(true); // ą
    expect(rangesCover(polishRanges, 0x0119)).toBe(true); // ę
    expect(rangesCover(polishRanges, 0x0142)).toBe(true); // ł
    expect(rangesCover(polishRanges, 0x015b)).toBe(true); // ś
    expect(rangesCover(polishRanges, 0x0107)).toBe(true); // ć
    expect(rangesCover(polishRanges, 0x0144)).toBe(true); // ń
    expect(rangesCover(polishRanges, 0x017a)).toBe(true); // ź
    expect(rangesCover(polishRanges, 0x017c)).toBe(true); // ż
  });
});

describe('FontLoader', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock('../../../../src/shapes/text/fonts/fontPersistence');

    // Stub the IDB persistence module: the fontLoader calls into it for
    // every fetch (read-before, write-after). Default mocks make every
    // call a cache miss + no-op write so existing tests behave as before.
    // Individual tests override to assert cache-hit / cache-write paths.
    loadCachedFontBinaryMock = vi.fn().mockResolvedValue(null);
    persistFontMock = vi.fn().mockResolvedValue(undefined);
    touchFontMock = vi.fn().mockResolvedValue(undefined);
    vi.doMock('../../../../src/shapes/text/fonts/fontPersistence', () => ({
      loadCachedFontBinary: loadCachedFontBinaryMock,
      persistFont: persistFontMock,
      touchFont: touchFontMock,
    }));

    // A `function`, not an arrow: the loader calls it with `new`.
    fontFaceCtor = vi.fn(function (family: string): FakeFontFace {
      return { family, load: vi.fn().mockResolvedValue({ family }) };
    });
    documentFontsAdd = vi.fn();
    documentFontsDelete = vi.fn();

    vi.stubGlobal('FontFace', fontFaceCtor);
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { add: documentFontsAdd, delete: documentFontsDelete },
    });
  });

  it('coalesces repeated and variable-weight requests while keeping upright and italic separate', async () => {
    const { createFontLoader } = await importLoader();
    const manifest = {
      version: 'test',
      entries: [
        {
          family: 'Inter',
          weights: [400, 700, 900],
          hasItalic: true,
          variable: true,
          urlTemplate:
            'https://fonts.example.invalid/inter/{weight}-{style}.ttf',
          approxBytes: 280_000,
        },
      ],
    };
    const upright = new Uint8Array([1, 2, 3]);
    const italic = new Uint8Array([4, 5, 6]);
    const binaries = new Map([
      ['https://fonts.example.invalid/inter/400-normal.ttf', upright],
      ['https://fonts.example.invalid/inter/400-italic.ttf', italic],
    ]);
    const fetcher = vi.fn(async (url: string) => {
      const bytes = binaries.get(url);
      if (!bytes) throw new Error(`Unexpected binary URL ${url}`);
      return bytes.buffer;
    });
    const loader = createFontLoader({ manifest, fetcher });
    const onLoad = vi.fn();
    loader.onFontLoaded(onLoad);

    await Promise.all([
      loader.ensureFontLoaded('Inter', 400, false),
      loader.ensureFontLoaded('Inter', 400, false),
      loader.ensureFontLoaded('Inter', 400, false),
      loader.ensureFontLoaded('Inter', 700, false),
      loader.ensureFontLoaded('Inter', 900, false),
      loader.ensureFontLoaded('Inter', 700, true),
    ]);

    expect(fetcher.mock.calls.map(([url]) => url).sort()).toEqual(
      [...binaries.keys()].sort(),
    );
    expect(documentFontsAdd).toHaveBeenCalledTimes(2);
    const { getRegistered } =
      await import('../../../../src/shapes/text/harfbuzzjs/fontRegistry');
    expect(getRegistered('Inter', 400, false)?.resourceBytes).toEqual([
      ...upright,
    ]);
    expect(getRegistered('Inter', 400, true)?.resourceBytes).toEqual([
      ...italic,
    ]);
    expect(loader.getLoadState('Inter', 400, false)).toBe('loaded');
    expect(loader.getLoadState('Inter', 700, false)).toBe('loaded');
    expect(loader.getLoadState('Inter', 900, false)).toBe('loaded');
    expect(loader.getLoadState('Inter', 700, true)).toBe('loaded');
    expect(onLoad).toHaveBeenCalledWith('Inter', 400, false);
  });

  it('leaves unsupported italic and unknown families idle for fallback', async () => {
    const { createFontLoader } = await importLoader();
    const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
    const fetcher = vi.fn(
      async () => new Uint8Array([1]).buffer as ArrayBuffer,
    );
    const loader = createFontLoader({
      manifest: BUILTIN_SAMPLE_MANIFEST,
      fetcher,
    });
    await loader.ensureFontLoaded('Roboto', 400, true);
    expect(fetcher).not.toHaveBeenCalled();
    expect(loader.getLoadState('Roboto', 400, true)).toBe('idle');

    await loader.ensureFontLoaded('SomeUnknownFont', 400, false);
    expect(fetcher).not.toHaveBeenCalled();
    expect(loader.getLoadState('SomeUnknownFont', 400, false)).toBe('idle');
    expect(loader.knowsFamily('SomeUnknownFont')).toBe(false);
    expect(loader.knowsFamily(BUILTIN_SAMPLE_MANIFEST.entries[0]!.family)).toBe(
      true,
    );
  });

  it('static-font: per-(weight, style) fetch; Georgia 400 vs 700 italic are two fetches', async () => {
    const { createFontLoader } = await importLoader();
    const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
    const fetcher = vi.fn(
      async (_url: string) => new Uint8Array([1]).buffer as ArrayBuffer,
    );
    const loader = createFontLoader({
      manifest: BUILTIN_SAMPLE_MANIFEST,
      fetcher,
    });

    await Promise.all([
      loader.ensureFontLoaded('Georgia', 400, false),
      loader.ensureFontLoaded('Georgia', 700, true),
    ]);

    expect(fetcher).toHaveBeenCalledTimes(2);
    // URL substitution must have happened: one upright, one italic.
    const urls = fetcher.mock.calls.map((c) => c[0]);
    expect(urls).toContain(
      'https://fonts.example.invalid/georgia/400-normal.woff2',
    );
    expect(urls).toContain(
      'https://fonts.example.invalid/georgia/700-italic.woff2',
    );
  });

  it('fetch failure marks slot failed and re-throws', async () => {
    const { createFontLoader } = await importLoader();
    const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
    const fetcher = vi.fn(async () => {
      throw new Error('boom');
    });
    const loader = createFontLoader({
      manifest: BUILTIN_SAMPLE_MANIFEST,
      fetcher,
    });

    await expect(loader.ensureFontLoaded('Inter', 400, false)).rejects.toThrow(
      'boom',
    );
    expect(loader.getLoadState('Inter', 400, false)).toBe('failed');
  });

  it('shares one CSS and full binary fetch for concurrent variable-weight callers', async () => {
    const { createFontLoader } = await importLoader();
    const manifest = {
      version: '1',
      entries: [
        {
          family: 'Montserrat',
          weights: [400],
          hasItalic: false,
          variable: true,
          urlType: 'css-then-binary' as const,
          urlTemplate:
            'https://fonts.googleapis.com/css2?family=Montserrat:ital,wght@0,400&display=swap',
          approxBytes: 100_000,
        },
      ],
    };
    const fetcher = vi.fn(
      async (_url: string) => new Uint8Array([9, 9, 9]).buffer as ArrayBuffer,
    );
    const textFetcher = vi.fn(
      async (_url: string) =>
        `
          /* @font-face {
            src: url(https://commented-out.example.com/never.woff2);
            unicode-range: U+0000-007F;
          } */
          @font-face {
            font-family: 'Montserrat';
            src: url(https://fonts.gstatic.com/s/montserrat/v25/JTUSjIg1_i6t8kCHKm459Wlhyw.woff2) format('woff2');
            unicode-range: U+0000-00FF;
          }
        `,
    );
    const loader = createFontLoader({ manifest, fetcher, textFetcher });

    await Promise.all([
      loader.ensureFontLoaded('Montserrat', 400, false),
      loader.ensureFontLoaded('Montserrat', 700, false),
      loader.ensureFontLoaded('Montserrat', 900, false),
    ]);

    expect(textFetcher).toHaveBeenCalledTimes(1);
    expect(textFetcher).toHaveBeenCalledWith(
      'https://fonts.googleapis.com/css2?family=Montserrat:ital,wght@0,400&display=swap',
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(textFetcher.mock.invocationCallOrder[0]).toBeLessThan(
      fetcher.mock.invocationCallOrder[0]!,
    );
    expect(fetcher).toHaveBeenCalledWith(
      'https://fonts.gstatic.com/s/montserrat/v25/JTUSjIg1_i6t8kCHKm459Wlhyw.woff2',
    );
    for (const weight of [400, 700, 900]) {
      expect(loader.getLoadState('Montserrat', weight, false)).toBe('loaded');
    }
  });

  it('registers both static CSS Latin faces with their own bytes and ranges', async () => {
    const { createFontLoader } = await importLoader();
    const manifest = {
      version: '1',
      entries: [
        {
          family: 'Lato',
          weights: [400],
          hasItalic: false,
          variable: false,
          urlType: 'css-then-binary' as const,
          urlTemplate: 'https://x/lato.css',
          approxBytes: 200_000,
        },
      ],
    };
    const css = `
      /* latin-ext */
      @font-face {
        src: url('https://cdn/lato-latin-ext.woff2') format('woff2');
        unicode-range: U+0100-017F;
      }
      /* latin */
      @font-face {
        src: url("https://cdn/lato-latin.woff2") format('woff2');
        unicode-range: U+0000-00FF;
      }
    `;
    const latin = new Uint8Array([0x41, 0x42]);
    const latinExtended = new Uint8Array([0x15, 0x16]);
    const binaries = new Map([
      ['https://cdn/lato-latin.woff2', latin],
      ['https://cdn/lato-latin-ext.woff2', latinExtended],
    ]);
    const fetcher = vi.fn(async (url: string) => {
      const bytes = binaries.get(url);
      if (!bytes) throw new Error(`Unexpected CSS font binary URL ${url}`);
      return bytes.buffer;
    });
    const textFetcher = vi.fn(async () => css);
    const loader = createFontLoader({ manifest, fetcher, textFetcher });

    await loader.ensureFontLoaded('Lato', 400, false);

    // BOTH eager subsets fetched in parallel (latin canonical + latin-ext as subset).
    expect(fetcher.mock.calls.map(([url]) => url).sort()).toEqual(
      [...binaries.keys()].sort(),
    );
    const { getRegistered, getRegisteredAllSubsets } =
      await import('../../../../src/shapes/text/harfbuzzjs/fontRegistry');
    const canonical = getRegistered('Lato', 400, false);
    expect(canonical?.subsetTag).toBeUndefined();
    expect(canonical?.unicodeRanges).toEqual([[0, 0xff]]);
    expect(canonical?.resourceBytes).toEqual([...latin]);
    const extended = getRegisteredAllSubsets('Lato', 400, false).find(
      (face) => face.subsetTag === 'latin-ext',
    );
    expect(extended?.unicodeRanges).toEqual([[0x0100, 0x017f]]);
    expect(extended?.resourceBytes).toEqual([...latinExtended]);
    expect(textFetcher).toHaveBeenCalledTimes(1);
  });

  it('css-then-binary urlType: CSS with no url() match → marks slot failed and throws', async () => {
    const { createFontLoader } = await importLoader();
    const manifest = {
      version: '1',
      entries: [
        {
          family: 'BrokenFont',
          weights: [400],
          hasItalic: false,
          variable: true,
          urlType: 'css-then-binary' as const,
          urlTemplate: 'https://fonts.example.com/broken.css',
          approxBytes: 0,
        },
      ],
    };
    const fetcher = vi.fn(
      async () => new Uint8Array([1]).buffer as ArrayBuffer,
    );
    const textFetcher = vi.fn(
      async () => '/* empty CSS, no url declarations */',
    );
    const loader = createFontLoader({ manifest, fetcher, textFetcher });

    await expect(
      loader.ensureFontLoaded('BrokenFont', 400, false),
    ).rejects.toThrow(/contained no @font-face blocks/);
    expect(fetcher).not.toHaveBeenCalled();
    expect(loader.getLoadState('BrokenFont', 400, false)).toBe('failed');
  });

  it('fetches all shipped eager subsets and defers Arabic until a matching codepoint', async () => {
    const { createFontLoader } = await importLoader();
    const manifest = {
      version: 'test',
      entries: ['Roboto', 'Lobster'].map((family) => ({
        family,
        weights: [400],
        hasItalic: false,
        variable: false,
        urlType: 'fontsource-api' as const,
        urlTemplate: `https://api.fontsource.org/v1/fonts/${family.toLowerCase()}`,
        subsetUrlTemplate: `https://cdn.jsdelivr.net/fontsource/fonts/${family.toLowerCase()}@latest/{subset}-{weight}-{style}.ttf`,
        approxBytes: 100_000,
      })),
    };
    const eagerRoboto = {
      latin: 'U+0000-00FF, U+0131',
      'latin-ext': 'U+0100-024F, U+1E00-1EFF',
      cyrillic: 'U+0400-04FF',
      'cyrillic-ext': 'U+0500-052F',
      vietnamese: 'U+1EA0-1EF9',
      greek: 'U+0370-03FF',
      'greek-ext': 'U+1F00-1FFF',
    };
    const metadata = new Map([
      [
        manifest.entries[0]!.urlTemplate,
        { ...eagerRoboto, arabic: 'U+0600-06FF' },
      ],
      [
        manifest.entries[1]!.urlTemplate,
        { latin: 'U+0000-00FF', 'latin-ext': 'U+0100-024F' },
      ],
    ]);
    const fetcher = vi.fn(
      async (_url: string) => new Uint8Array([1, 2, 3]).buffer as ArrayBuffer,
    );
    const textFetcher = vi.fn(async (url: string) => {
      const unicodeRange = metadata.get(url);
      if (!unicodeRange) throw new Error(`Unexpected metadata URL ${url}`);
      return JSON.stringify({
        subsets: Object.keys(unicodeRange),
        unicodeRange,
      });
    });
    const loader = createFontLoader({ manifest, fetcher, textFetcher });
    const url = (family: string, subset: string) =>
      `https://cdn.jsdelivr.net/fontsource/fonts/${family}@latest/${subset}-400-normal.ttf`;

    await loader.ensureFontLoaded('Roboto', 400, false);
    expect(textFetcher).toHaveBeenCalledExactlyOnceWith(
      manifest.entries[0]!.urlTemplate,
    );
    expect(fetcher.mock.calls.map(([url]) => url).sort()).toEqual(
      Object.keys(eagerRoboto)
        .map((subset) => url('roboto', subset))
        .sort(),
    );
    expect(loader.getLoadState('Roboto', 400, false)).toBe('loaded');

    fetcher.mockClear();
    await loader.ensureSubsetForCodepoint('Roboto', 400, false, 0x0627);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(url('roboto', 'arabic'));
    expect(textFetcher).toHaveBeenCalledTimes(1);

    fetcher.mockClear();
    await loader.ensureFontLoaded('Lobster', 400, false);
    expect(textFetcher).toHaveBeenLastCalledWith(
      manifest.entries[1]!.urlTemplate,
    );
    expect(fetcher.mock.calls.map(([url]) => url).sort()).toEqual(
      [url('lobster', 'latin'), url('lobster', 'latin-ext')].sort(),
    );
  });

  it('ensureSubsetForCodepoint primes deferredSubsets on demand when slot was loaded via IDB cache (no prior CSS/api fetch)', async () => {
    // Simulates: previous session cached Roboto latin TTF in IDB; doc-open
    // bootstrap registers it directly via `loadCachedFonts` without ever
    // running ensureFontLoaded → deferredSubsets stays empty. User types
    // Polish: observer calls ensureSubsetForCodepoint for 0x17C; the
    // loader must fetch metadata on demand and lazy-load latin-ext.
    const { createFontLoader } = await importLoader();
    const manifest = {
      version: '1',
      entries: [
        {
          family: 'Roboto',
          weights: [400],
          hasItalic: false,
          variable: false,
          urlType: 'fontsource-api' as const,
          urlTemplate: 'https://api.fontsource.org/v1/fonts/roboto',
          subsetUrlTemplate:
            'https://cdn.jsdelivr.net/fontsource/fonts/roboto@latest/{subset}-{weight}-{style}.ttf',
          approxBytes: 180_000,
        },
      ],
    };
    const fetcher = vi.fn(
      async () => new Uint8Array([1]).buffer as ArrayBuffer,
    );
    const textFetcher = vi.fn(async () =>
      JSON.stringify({
        subsets: ['latin', 'latin-ext'],
        unicodeRange: {
          latin: 'U+0000-00FF',
          'latin-ext': 'U+0100-024F',
        },
      }),
    );
    const loader = createFontLoader({ manifest, fetcher, textFetcher });
    // Skip ensureFontLoaded entirely: simulating IDB cache hot path
    // having registered the canonical font behind our back.
    await loader.ensureSubsetForCodepoint('Roboto', 400, false, 0x17c);
    // Metadata fetched on demand.
    expect(textFetcher).toHaveBeenCalledWith(
      'https://api.fontsource.org/v1/fonts/roboto',
    );
    // latin-ext fetched + registered.
    const urlsFetched = (fetcher.mock.calls as unknown as Array<[string]>).map(
      (c) => c[0],
    );
    expect(urlsFetched).toContain(
      'https://cdn.jsdelivr.net/fontsource/fonts/roboto@latest/latin-ext-400-normal.ttf',
    );
    // latin NOT fetched: the cache-hit fast path already registered it,
    // and the prime path marks 'latin' as already-loaded so a sibling
    // ensureSubsetForCodepoint call for an ASCII char doesn't re-fetch it.
    expect(urlsFetched).not.toContain(
      'https://cdn.jsdelivr.net/fontsource/fonts/roboto@latest/latin-400-normal.ttf',
    );
  });

  it('ensureSubsetForCodepoint dedups concurrent prime calls so a typing burst fires ONE metadata fetch', async () => {
    const { createFontLoader } = await importLoader();
    const manifest = {
      version: '1',
      entries: [
        {
          family: 'Roboto',
          weights: [400],
          hasItalic: false,
          variable: false,
          urlType: 'fontsource-api' as const,
          urlTemplate: 'https://api.fontsource.org/v1/fonts/roboto',
          subsetUrlTemplate:
            'https://cdn.jsdelivr.net/fontsource/fonts/roboto@latest/{subset}-{weight}-{style}.ttf',
          approxBytes: 180_000,
        },
      ],
    };
    const fetcher = vi.fn(
      async () => new Uint8Array([1]).buffer as ArrayBuffer,
    );
    const textFetcher = vi.fn(async () =>
      JSON.stringify({
        subsets: ['latin', 'latin-ext'],
        unicodeRange: { latin: 'U+0000-00FF', 'latin-ext': 'U+0100-024F' },
      }),
    );
    const loader = createFontLoader({ manifest, fetcher, textFetcher });
    // 4-char Polish burst: all 4 codepoints kick off ensureSubsetForCodepoint
    // before the first metadata fetch resolves.
    await Promise.all([
      loader.ensureSubsetForCodepoint('Roboto', 400, false, 0x17c), // ż
      loader.ensureSubsetForCodepoint('Roboto', 400, false, 0xf3), // ó (latin BMP: covered by canonical's range)
      loader.ensureSubsetForCodepoint('Roboto', 400, false, 0x142), // ł
      loader.ensureSubsetForCodepoint('Roboto', 400, false, 0x107), // ć
    ]);
    expect(textFetcher).toHaveBeenCalledTimes(1);
  });

  it('fontsource-api urlType: rejects when subsetUrlTemplate is missing', async () => {
    const { createFontLoader } = await importLoader();
    const manifest = {
      version: '1',
      entries: [
        {
          family: 'Roboto',
          weights: [400],
          hasItalic: false,
          variable: false,
          urlType: 'fontsource-api' as const,
          urlTemplate: 'https://api.fontsource.org/v1/fonts/roboto',
          // intentionally missing subsetUrlTemplate
          approxBytes: 180_000,
        },
      ],
    };
    const textFetcher = vi.fn(async () =>
      JSON.stringify({ subsets: ['latin'] }),
    );
    const loader = createFontLoader({
      manifest,
      fetcher: vi.fn(),
      textFetcher,
    });
    await expect(loader.ensureFontLoaded('Roboto', 400, false)).rejects.toThrow(
      /subsetUrlTemplate/,
    );
  });

  it('destroy clears listeners (no further notifications)', async () => {
    const { createFontLoader } = await importLoader();
    const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
    const fetcher = vi.fn(
      async () => new Uint8Array([1]).buffer as ArrayBuffer,
    );
    const loader = createFontLoader({
      manifest: BUILTIN_SAMPLE_MANIFEST,
      fetcher,
    });
    const onLoad = vi.fn();
    loader.onFontLoaded(onLoad);

    loader.destroy();
    await loader.ensureFontLoaded('Inter', 400, false);

    expect(onLoad).not.toHaveBeenCalled();
  });

  it('destroy releases state and rejects a late in-flight cache write', async () => {
    const { createFontLoader } = await importLoader();
    const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
    let release!: (bytes: ArrayBuffer) => void;
    const fetcher = vi.fn(
      () =>
        new Promise<ArrayBuffer>((resolve) => {
          release = resolve;
        }),
    );
    const loader = createFontLoader({
      manifest: BUILTIN_SAMPLE_MANIFEST,
      fetcher,
    });
    const pending = loader.ensureFontLoaded('Inter', 400, false);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());

    loader.destroy();
    release(new Uint8Array([1]).buffer);
    await pending;

    expect(loader.getLoadState('Inter', 400, false)).toBe('idle');
  });

  describe('IndexedDB cache integration', () => {
    it('cache hit on canonical slot → skips network fetch, registers from cache + touches LRU', async () => {
      const cachedBuffer = new Uint8Array([99, 99, 99]).buffer as ArrayBuffer;
      loadCachedFontBinaryMock.mockResolvedValueOnce(cachedBuffer);

      const { createFontLoader } = await importLoader();
      const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
      const fetcher = vi.fn(
        async () => new Uint8Array([1, 2, 3]).buffer as ArrayBuffer,
      );
      const textFetcher = vi.fn(async () => '@font-face { src: url(x); }');
      const loader = createFontLoader({
        manifest: BUILTIN_SAMPLE_MANIFEST,
        fetcher,
        textFetcher,
      });

      await loader.ensureFontLoaded('Inter', 400, false);

      // Cache hit short-circuits the network path entirely.
      expect(fetcher).not.toHaveBeenCalled();
      expect(textFetcher).not.toHaveBeenCalled();
      // The cached bytes landed in the registry (which admits its own copy).
      const { getRegistered } =
        await import('../../../../src/shapes/text/harfbuzzjs/fontRegistry');
      const entry = getRegistered('Inter', 400, false);
      expect(entry).not.toBeNull();
      expect(entry!.buffer).not.toBe(cachedBuffer);
      expect(new Uint8Array(entry!.buffer)).toEqual(
        new Uint8Array(cachedBuffer),
      );
      // LRU touched so the cached font stays hot. Inter is a single-binary
      // entry (no urlType), so the lookup carries no subsetTag.
      expect(touchFontMock).toHaveBeenCalledWith(
        'Inter',
        400,
        false,
        'google',
        undefined,
      );
      // No write: we already had it cached.
      expect(persistFontMock).not.toHaveBeenCalled();
      expect(loader.getLoadState('Inter', 400, false)).toBe('loaded');
    });

    it.each([
      ['a static binary carries no weight axis', undefined],
      // The sample manifest's Inter is variable: its one slot is 400.
      ['a variable binary carries its slot weight', { wght: 400 }],
    ] as const)('persists fetched axes: %s', async (_, expected) => {
      const { syntheticFontFace } = await import('@repo/workspace/testing');
      const bytes = syntheticFontFace({
        weightClass: 300,
        ...(expected ? { wght: { min: 100, default: 400, max: 900 } } : {}),
      });
      const { createFontLoader } = await importLoader();
      const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
      const loader = createFontLoader({
        manifest: BUILTIN_SAMPLE_MANIFEST,
        fetcher: vi.fn(async () => bytes.slice().buffer),
      });
      await loader.ensureFontLoaded('Inter', 300, false);
      expect(persistFontMock).toHaveBeenCalledTimes(1);
      expect(persistFontMock.mock.calls[0]![0].axes).toEqual(expected);
    });

    it('cache miss → fetches binary AND persists the result for next session', async () => {
      loadCachedFontBinaryMock.mockResolvedValue(null);
      const freshBuffer = new Uint8Array([77, 77]).buffer as ArrayBuffer;

      const { createFontLoader } = await importLoader();
      const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
      const fetcher = vi.fn(async () => freshBuffer);
      const loader = createFontLoader({
        manifest: BUILTIN_SAMPLE_MANIFEST,
        fetcher,
      });

      // Inter in the sample manifest is a direct binary URL (not
      // css-then-binary), so we hit the simple persist-then-register branch.
      await loader.ensureFontLoaded('Inter', 400, false);

      expect(fetcher).toHaveBeenCalledTimes(1);
      // Persist fired with the freshly-fetched buffer + source='google'.
      expect(persistFontMock).toHaveBeenCalledTimes(1);
      const persistedEntry = persistFontMock.mock.calls[0]![0] as {
        family: string;
        weight: number;
        italic: boolean;
        ttf: ArrayBuffer;
        source: string;
      };
      expect(persistedEntry.family).toBe('Inter');
      expect(persistedEntry.weight).toBe(400);
      expect(persistedEntry.italic).toBe(false);
      expect(persistedEntry.ttf).toBe(freshBuffer);
      expect(persistedEntry.source).toBe('google');
      // The registry retains its own copy of the fetched bytes.
      const { getRegistered } =
        await import('../../../../src/shapes/text/harfbuzzjs/fontRegistry');
      const entry = getRegistered('Inter', 400, false);
      expect(entry).not.toBeNull();
      expect(entry!.buffer).not.toBe(freshBuffer);
      expect(new Uint8Array(entry!.buffer)).toEqual(
        new Uint8Array(freshBuffer),
      );
    });

    it('cache miss for css-then-binary font persists every fetched subset keyed by subsetTag', async () => {
      loadCachedFontBinaryMock.mockResolvedValue(null);
      const { createFontLoader } = await importLoader();

      const manifest = {
        version: '1',
        entries: [
          {
            family: 'Lato',
            weights: [400],
            hasItalic: false,
            variable: false,
            urlType: 'css-then-binary' as const,
            urlTemplate:
              'https://fonts.googleapis.com/css2?family=Lato:wght@400&display=swap',
            approxBytes: 50_000,
          },
        ],
      };

      // Two subsets: latin (canonical) + latin-ext (auxiliary). Both get
      // fetched, registered, AND persisted under their respective subsetTag
      // so warm-cache restarts skip every subset's network round-trip.
      const css = `
        /* latin-ext */
        @font-face { font-family: 'Lato'; src: url(https://x/latin-ext.woff2) format('woff2'); unicode-range: U+0100-024F; }
        /* latin */
        @font-face { font-family: 'Lato'; src: url(https://x/latin.woff2) format('woff2'); unicode-range: U+0000-00FF; }
      `;

      let callIdx = 0;
      const fetcher = vi.fn(async () => {
        callIdx += 1;
        return new Uint8Array([callIdx]).buffer as ArrayBuffer;
      });
      const textFetcher = vi.fn(async () => css);
      const loader = createFontLoader({ manifest, fetcher, textFetcher });

      await loader.ensureFontLoaded('Lato', 400, false);

      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(persistFontMock).toHaveBeenCalledTimes(2);
      const persistedTags = persistFontMock.mock.calls
        .map((c) => (c[0] as { subsetTag?: string }).subsetTag)
        .sort();
      expect(persistedTags).toEqual(['latin', 'latin-ext']);
      for (const call of persistFontMock.mock.calls) {
        const entry = call[0] as { family: string; source: string };
        expect(entry.family).toBe('Lato');
        expect(entry.source).toBe('google');
      }
    });

    it('cache hit on css-then-binary font looks up the latin subset by subsetTag', async () => {
      const cachedBuffer = new Uint8Array([42]).buffer as ArrayBuffer;
      loadCachedFontBinaryMock.mockResolvedValueOnce(cachedBuffer);

      const { createFontLoader } = await importLoader();

      const manifest = {
        version: '1',
        entries: [
          {
            family: 'Lato',
            weights: [400],
            hasItalic: false,
            variable: false,
            urlType: 'css-then-binary' as const,
            urlTemplate:
              'https://fonts.googleapis.com/css2?family=Lato:wght@400&display=swap',
            approxBytes: 50_000,
          },
        ],
      };

      const fetcher = vi.fn(
        async () => new Uint8Array([0]).buffer as ArrayBuffer,
      );
      const textFetcher = vi.fn(async () => '');
      const loader = createFontLoader({ manifest, fetcher, textFetcher });

      await loader.ensureFontLoaded('Lato', 400, false);

      expect(fetcher).not.toHaveBeenCalled();
      expect(textFetcher).not.toHaveBeenCalled();
      expect(loadCachedFontBinaryMock).toHaveBeenCalledWith(
        'Lato',
        400,
        false,
        'google',
        'latin',
      );
      expect(touchFontMock).toHaveBeenCalledWith(
        'Lato',
        400,
        false,
        'google',
        'latin',
      );
    });
  });
});
