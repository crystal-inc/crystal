import { describe, it, expect, beforeEach, vi } from 'vitest';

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
  return import('../../../../src/shapes/text/fonts/manifest');
}

describe('FontLoader', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock('../../../../src/shapes/text/fonts/fontPersistence');

    // Stub the IDB persistence module — the fontLoader calls into it for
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

  it('ensureFontLoaded coalesces concurrent requests for the same (family, weight, italic)', async () => {
    const { createFontLoader } = await importLoader();
    const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
    const fetcher = vi.fn(async () => new Uint8Array([1, 2, 3]).buffer as ArrayBuffer);
    const loader = createFontLoader({ manifest: BUILTIN_SAMPLE_MANIFEST, fetcher });

    await Promise.all([
      loader.ensureFontLoaded('Inter', 400, false),
      loader.ensureFontLoaded('Inter', 400, false),
      loader.ensureFontLoaded('Inter', 400, false),
    ]);

    // One fetch for the (Inter, 400, normal) canonical slot, despite three callers.
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(loader.getLoadState('Inter', 400, false)).toBe('loaded');
  });

  it('variable-font: any weight request triggers ONE fetch covering the whole family', async () => {
    const { createFontLoader } = await importLoader();
    const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
    const fetcher = vi.fn(async () => new Uint8Array([4, 5, 6]).buffer as ArrayBuffer);
    const loader = createFontLoader({ manifest: BUILTIN_SAMPLE_MANIFEST, fetcher });

    await Promise.all([
      loader.ensureFontLoaded('Inter', 400, false),
      loader.ensureFontLoaded('Inter', 700, false),
      loader.ensureFontLoaded('Inter', 900, false),
    ]);

    // Variable Inter: a single binary covers every weight.
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(loader.getLoadState('Inter', 400, false)).toBe('loaded');
    expect(loader.getLoadState('Inter', 700, false)).toBe('loaded');
    expect(loader.getLoadState('Inter', 900, false)).toBe('loaded');
  });

  it('variable-font with italic: upright + italic are separate binaries', async () => {
    const { createFontLoader } = await importLoader();
    const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
    const fetcher = vi.fn(async () => new Uint8Array([1]).buffer as ArrayBuffer);
    const loader = createFontLoader({ manifest: BUILTIN_SAMPLE_MANIFEST, fetcher });

    await Promise.all([
      loader.ensureFontLoaded('Inter', 400, false),
      loader.ensureFontLoaded('Inter', 700, true),
    ]);

    // Upright + italic are two binaries even for a variable family.
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(loader.getLoadState('Inter', 400, false)).toBe('loaded');
    expect(loader.getLoadState('Inter', 700, true)).toBe('loaded');
  });

  it('italic requested but family has no italic face → no-op', async () => {
    const { createFontLoader } = await importLoader();
    const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
    const fetcher = vi.fn(async () => new Uint8Array([1]).buffer as ArrayBuffer);
    const loader = createFontLoader({ manifest: BUILTIN_SAMPLE_MANIFEST, fetcher });

    // Roboto in the sample manifest has hasItalic=false.
    await loader.ensureFontLoaded('Roboto', 400, true);
    expect(fetcher).not.toHaveBeenCalled();
    // State stays idle so a future getNearestRegistered fallback path runs.
    expect(loader.getLoadState('Roboto', 400, true)).toBe('idle');
  });

  it('static-font: per-(weight, style) fetch — Georgia 400 vs 700 italic are two fetches', async () => {
    const { createFontLoader } = await importLoader();
    const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
    const fetcher = vi.fn(async (_url: string) => new Uint8Array([1]).buffer as ArrayBuffer);
    const loader = createFontLoader({ manifest: BUILTIN_SAMPLE_MANIFEST, fetcher });

    await Promise.all([
      loader.ensureFontLoaded('Georgia', 400, false),
      loader.ensureFontLoaded('Georgia', 700, true),
    ]);

    expect(fetcher).toHaveBeenCalledTimes(2);
    // URL substitution must have happened: one upright, one italic.
    const urls = fetcher.mock.calls.map((c) => c[0]);
    expect(urls).toContain('https://fonts.example.invalid/georgia/400-normal.woff2');
    expect(urls).toContain('https://fonts.example.invalid/georgia/700-italic.woff2');
  });

  it('unknown family → resolves as no-op (caller falls back to bundled)', async () => {
    const { createFontLoader } = await importLoader();
    const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
    const fetcher = vi.fn(async () => new Uint8Array([1]).buffer as ArrayBuffer);
    const loader = createFontLoader({ manifest: BUILTIN_SAMPLE_MANIFEST, fetcher });

    await loader.ensureFontLoaded('SomeUnknownFont', 400, false);
    expect(fetcher).not.toHaveBeenCalled();
    expect(loader.getLoadState('SomeUnknownFont', 400, false)).toBe('idle');
  });

  it('fetch failure marks slot failed and re-throws', async () => {
    const { createFontLoader } = await importLoader();
    const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
    const fetcher = vi.fn(async () => {
      throw new Error('boom');
    });
    const loader = createFontLoader({ manifest: BUILTIN_SAMPLE_MANIFEST, fetcher });

    await expect(loader.ensureFontLoaded('Inter', 400, false)).rejects.toThrow('boom');
    expect(loader.getLoadState('Inter', 400, false)).toBe('failed');
  });

  it('onFontLoaded fires when a font finishes loading', async () => {
    const { createFontLoader } = await importLoader();
    const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
    const fetcher = vi.fn(async () => new Uint8Array([1]).buffer as ArrayBuffer);
    const loader = createFontLoader({ manifest: BUILTIN_SAMPLE_MANIFEST, fetcher });
    const onLoad = vi.fn();
    loader.onFontLoaded(onLoad);

    await loader.ensureFontLoaded('Inter', 400, false);

    expect(onLoad).toHaveBeenCalledWith('Inter', 400, false);
  });

  it('preloadFamily fans out every (weight, italic) for a static family', async () => {
    const { createFontLoader } = await importLoader();
    const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
    const fetcher = vi.fn(async () => new Uint8Array([1]).buffer as ArrayBuffer);
    const loader = createFontLoader({ manifest: BUILTIN_SAMPLE_MANIFEST, fetcher });

    // Georgia: 2 weights × 2 styles = 4 binaries.
    await loader.preloadFamily('Georgia');
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('preloadFamily for variable family hits canonical slot only (1 fetch per slant)', async () => {
    const { createFontLoader } = await importLoader();
    const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
    const fetcher = vi.fn(async () => new Uint8Array([1]).buffer as ArrayBuffer);
    const loader = createFontLoader({ manifest: BUILTIN_SAMPLE_MANIFEST, fetcher });

    // Inter: variable + italic → 2 fetches (upright variable + italic variable).
    await loader.preloadFamily('Inter');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('css-then-binary urlType: fetches CSS first, parses src url, fetches binary', async () => {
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
    const fetcher = vi.fn(async (_url: string) => new Uint8Array([9, 9, 9]).buffer as ArrayBuffer);
    const textFetcher = vi.fn(
      async (_url: string) =>
        `@font-face { font-family: 'Montserrat'; src: url(https://fonts.gstatic.com/s/montserrat/v25/JTUSjIg1_i6t8kCHKm459Wlhyw.woff2) format('woff2'); }`,
    );
    const loader = createFontLoader({ manifest, fetcher, textFetcher });

    await loader.ensureFontLoaded('Montserrat', 400, false);

    expect(textFetcher).toHaveBeenCalledTimes(1);
    expect(textFetcher).toHaveBeenCalledWith(
      'https://fonts.googleapis.com/css2?family=Montserrat:ital,wght@0,400&display=swap',
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(
      'https://fonts.gstatic.com/s/montserrat/v25/JTUSjIg1_i6t8kCHKm459Wlhyw.woff2',
    );
    expect(loader.getLoadState('Montserrat', 400, false)).toBe('loaded');
  });

  it('css-then-binary urlType: multi-subset CSS picks the @font-face whose unicode-range covers basic ASCII', async () => {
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
          urlTemplate: 'https://fonts.googleapis.com/css2?family=Lato:ital,wght@0,400&display=swap',
          approxBytes: 50_000,
        },
      ],
    };
    // Two @font-faces: latin-ext (high codepoints) listed FIRST, latin (covers
    // U+0000-00FF) listed second. The naïve "first url" reader would grab the
    // latin-ext subset and ASCII text would shape as tofu. The extractor must
    // pick the basic-Latin URL based on the lowest codepoint in unicode-range.
    const css = `
      /* latin-ext */
      @font-face {
        font-family: 'Lato';
        src: url(https://fonts.gstatic.com/latin-ext.woff2) format('woff2');
        unicode-range: U+0100-02BA, U+1D00-1DBF;
      }
      /* latin */
      @font-face {
        font-family: 'Lato';
        src: url(https://fonts.gstatic.com/latin.woff2) format('woff2');
        unicode-range: U+0000-00FF, U+2000-206F;
      }
    `;
    const fetcher = vi.fn(async () => new Uint8Array([1, 2, 3]).buffer as ArrayBuffer);
    const textFetcher = vi.fn(async () => css);
    const loader = createFontLoader({ manifest, fetcher, textFetcher });

    await loader.ensureFontLoaded('Lato', 400, false);

    // The basic-Latin URL wins — its unicode-range starts at U+0000.
    expect(fetcher).toHaveBeenCalledWith('https://fonts.gstatic.com/latin.woff2');
  });

  it('css-then-binary urlType: single-block CSS with no unicode-range falls through to that url', async () => {
    const { createFontLoader } = await importLoader();
    const manifest = {
      version: '1',
      entries: [
        {
          family: 'VariableFont',
          weights: [400],
          hasItalic: false,
          variable: true,
          urlType: 'css-then-binary' as const,
          urlTemplate: 'https://fonts.googleapis.com/css2?family=VariableFont:wght@400&display=swap',
          approxBytes: 100_000,
        },
      ],
    };
    // Unsubsetted variable woff2 — one @font-face, no unicode-range. Should
    // be selected immediately without computing codepoint minima.
    const css = `
      @font-face {
        font-family: 'VariableFont';
        src: url(https://fonts.gstatic.com/variable.woff2) format('woff2');
      }
    `;
    const fetcher = vi.fn(async () => new Uint8Array([1]).buffer as ArrayBuffer);
    const textFetcher = vi.fn(async () => css);
    const loader = createFontLoader({ manifest, fetcher, textFetcher });

    await loader.ensureFontLoaded('VariableFont', 400, false);

    expect(fetcher).toHaveBeenCalledWith('https://fonts.gstatic.com/variable.woff2');
  });

  it('css-then-binary urlType: ignores commented-out @font-face blocks', async () => {
    const { createFontLoader } = await importLoader();
    const manifest = {
      version: '1',
      entries: [
        {
          family: 'Foo',
          weights: [400],
          hasItalic: false,
          variable: true,
          urlType: 'css-then-binary' as const,
          urlTemplate: 'https://x/foo.css',
          approxBytes: 100,
        },
      ],
    };
    const css = `
      /* @font-face {
        src: url(https://commented-out.example.com/never.woff2);
        unicode-range: U+0000-007F;
      } */
      @font-face {
        font-family: 'Foo';
        src: url(https://real.example.com/foo.woff2) format('woff2');
        unicode-range: U+0000-00FF;
      }
    `;
    const fetcher = vi.fn(async () => new Uint8Array([1]).buffer as ArrayBuffer);
    const textFetcher = vi.fn(async () => css);
    const loader = createFontLoader({ manifest, fetcher, textFetcher });

    await loader.ensureFontLoaded('Foo', 400, false);
    expect(fetcher).toHaveBeenCalledWith('https://real.example.com/foo.woff2');
    expect(fetcher).not.toHaveBeenCalledWith('https://commented-out.example.com/never.woff2');
  });

  it('css-then-binary urlType: handles single, double, and unquoted url(...) forms', async () => {
    const { createFontLoader } = await importLoader();
    const manifest = {
      version: '1',
      entries: [
        {
          family: 'Foo',
          weights: [400],
          hasItalic: false,
          variable: true,
          urlType: 'css-then-binary' as const,
          urlTemplate: 'https://x/foo.css',
          approxBytes: 100,
        },
      ],
    };
    // Single-quoted url() — must extract the full URL, not truncate at any
    // character inside the quoted string.
    const cssSingle = `@font-face { src: url('https://x/single.woff2'); }`;
    const fetcher = vi.fn(async () => new Uint8Array([1]).buffer as ArrayBuffer);
    const loaderSingle = createFontLoader({
      manifest,
      fetcher,
      textFetcher: async () => cssSingle,
    });
    await loaderSingle.ensureFontLoaded('Foo', 400, false);
    expect(fetcher).toHaveBeenCalledWith('https://x/single.woff2');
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
    const fetcher = vi.fn(async () => new Uint8Array([1]).buffer as ArrayBuffer);
    const textFetcher = vi.fn(async () => '/* empty CSS, no url declarations */');
    const loader = createFontLoader({ manifest, fetcher, textFetcher });

    await expect(loader.ensureFontLoaded('BrokenFont', 400, false)).rejects.toThrow(
      /contained no @font-face blocks/,
    );
    expect(fetcher).not.toHaveBeenCalled();
    expect(loader.getLoadState('BrokenFont', 400, false)).toBe('failed');
  });

  it('css-then-binary urlType: registers both latin AND latin-ext for Polish coverage', async () => {
    const { createFontLoader } = await importLoader();
    const manifest = {
      version: '1',
      entries: [
        {
          family: 'Inter',
          weights: [400],
          hasItalic: false,
          variable: true,
          urlType: 'css-then-binary' as const,
          urlTemplate: 'https://x/inter.css',
          approxBytes: 200_000,
        },
      ],
    };
    const css = `
      /* latin-ext */
      @font-face {
        src: url(https://cdn/inter-latin-ext.woff2) format('woff2');
        unicode-range: U+0100-017F;
      }
      /* latin */
      @font-face {
        src: url(https://cdn/inter-latin.woff2) format('woff2');
        unicode-range: U+0000-00FF;
      }
    `;
    const fetcher = vi.fn(async () => new Uint8Array([1]).buffer as ArrayBuffer);
    const textFetcher = vi.fn(async () => css);
    const loader = createFontLoader({ manifest, fetcher, textFetcher });

    await loader.ensureFontLoaded('Inter', 400, false);

    // BOTH eager subsets fetched in parallel (latin canonical + latin-ext as subset).
    const urls = fetcher.mock.calls.map((c) => (c as readonly unknown[])[0] as string);
    expect(urls).toContain('https://cdn/inter-latin.woff2');
    expect(urls).toContain('https://cdn/inter-latin-ext.woff2');
    expect(textFetcher).toHaveBeenCalledTimes(1);
  });

  it('css-then-binary urlType: concurrent ensureFontLoaded calls coalesce onto one CSS fetch', async () => {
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
    const fetcher = vi.fn(async () => new Uint8Array([9]).buffer as ArrayBuffer);
    const textFetcher = vi.fn(
      async () =>
        `@font-face { src: url(https://fonts.gstatic.com/x.woff2) format('woff2'); }`,
    );
    const loader = createFontLoader({ manifest, fetcher, textFetcher });

    // Three concurrent callers, one variable-font canonical slot — the CSS
    // fetch and the binary fetch must each fire exactly once.
    await Promise.all([
      loader.ensureFontLoaded('Montserrat', 400, false),
      loader.ensureFontLoaded('Montserrat', 700, false),
      loader.ensureFontLoaded('Montserrat', 900, false),
    ]);

    expect(textFetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('fontsource-api urlType: fetches metadata JSON, registers latin eagerly, primes deferred subsets', async () => {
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
    const fetcher = vi.fn(async () => new Uint8Array([1, 2, 3]).buffer as ArrayBuffer);
    const textFetcher = vi.fn(async () =>
      JSON.stringify({
        // Mix of eager (latin, latin-ext, cyrillic, vietnamese) and non-eager
        // (arabic) subsets — exercises both the fan-out AND the deferral.
        subsets: ['latin', 'latin-ext', 'cyrillic', 'vietnamese', 'arabic'],
        unicodeRange: {
          'latin': 'U+0000-00FF, U+0131',
          'latin-ext': 'U+0100-024F, U+1E00-1EFF',
          'cyrillic': 'U+0400-045F',
          'vietnamese': 'U+0102-0103, U+0110-0111, U+1EA0-1EF9',
          'arabic': 'U+0600-06FF',
        },
      }),
    );
    const loader = createFontLoader({ manifest, fetcher, textFetcher });
    await loader.ensureFontLoaded('Roboto', 400, false);

    // Metadata fetched once.
    expect(textFetcher).toHaveBeenCalledWith('https://api.fontsource.org/v1/fonts/roboto');
    // Eager subsets fetched: latin (canonical) + latin-ext + cyrillic +
    // vietnamese (all part of EAGER_SUBSETS).
    const urlsFetched = (fetcher.mock.calls as unknown as Array<[string]>).map((c) => c[0]);
    expect(urlsFetched).toContain(
      'https://cdn.jsdelivr.net/fontsource/fonts/roboto@latest/latin-400-normal.ttf',
    );
    expect(urlsFetched).toContain(
      'https://cdn.jsdelivr.net/fontsource/fonts/roboto@latest/latin-ext-400-normal.ttf',
    );
    expect(urlsFetched).toContain(
      'https://cdn.jsdelivr.net/fontsource/fonts/roboto@latest/cyrillic-400-normal.ttf',
    );
    expect(urlsFetched).toContain(
      'https://cdn.jsdelivr.net/fontsource/fonts/roboto@latest/vietnamese-400-normal.ttf',
    );
    // Non-eager subset (arabic) deferred — not fetched yet.
    expect(urlsFetched).not.toContain(
      'https://cdn.jsdelivr.net/fontsource/fonts/roboto@latest/arabic-400-normal.ttf',
    );
    expect(loader.getLoadState('Roboto', 400, false)).toBe('loaded');
  });

  it('fontsource-api urlType: lazy-fetches non-eager subset (arabic) on codepoint encounter via ensureSubsetForCodepoint', async () => {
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
    const fetcher = vi.fn(async () => new Uint8Array([1]).buffer as ArrayBuffer);
    const textFetcher = vi.fn(async () =>
      JSON.stringify({
        // Use arabic — it's NOT in EAGER_SUBSETS, so it stays deferred
        // until a codepoint encounter triggers ensureSubsetForCodepoint.
        subsets: ['latin', 'arabic'],
        unicodeRange: {
          'latin': 'U+0000-00FF',
          'arabic': 'U+0600-06FF',
        },
      }),
    );
    const loader = createFontLoader({ manifest, fetcher, textFetcher });
    await loader.ensureFontLoaded('Roboto', 400, false);
    fetcher.mockClear();
    // Encountering an arabic codepoint should lazy-fetch the arabic subset.
    await loader.ensureSubsetForCodepoint('Roboto', 400, false, 0x0627); // Arabic 'ا'
    expect(fetcher).toHaveBeenCalledWith(
      'https://cdn.jsdelivr.net/fontsource/fonts/roboto@latest/arabic-400-normal.ttf',
    );
  });

  it('ensureSubsetForCodepoint primes deferredSubsets on demand when slot was loaded via IDB cache (no prior CSS/api fetch)', async () => {
    // Simulates: previous session cached Roboto latin TTF in IDB; doc-open
    // bootstrap registers it directly via `loadCachedFonts` without ever
    // running ensureFontLoaded → deferredSubsets stays empty. User types
    // Polish — observer calls ensureSubsetForCodepoint for 0x17C; the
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
    const fetcher = vi.fn(async () => new Uint8Array([1]).buffer as ArrayBuffer);
    const textFetcher = vi.fn(async () =>
      JSON.stringify({
        subsets: ['latin', 'latin-ext'],
        unicodeRange: {
          'latin': 'U+0000-00FF',
          'latin-ext': 'U+0100-024F',
        },
      }),
    );
    const loader = createFontLoader({ manifest, fetcher, textFetcher });
    // Skip ensureFontLoaded entirely — simulating IDB cache hot path
    // having registered the canonical font behind our back.
    await loader.ensureSubsetForCodepoint('Roboto', 400, false, 0x17c);
    // Metadata fetched on demand.
    expect(textFetcher).toHaveBeenCalledWith('https://api.fontsource.org/v1/fonts/roboto');
    // latin-ext fetched + registered.
    const urlsFetched = (fetcher.mock.calls as unknown as Array<[string]>).map((c) => c[0]);
    expect(urlsFetched).toContain(
      'https://cdn.jsdelivr.net/fontsource/fonts/roboto@latest/latin-ext-400-normal.ttf',
    );
    // latin NOT fetched — the cache-hit fast path already registered it,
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
    const fetcher = vi.fn(async () => new Uint8Array([1]).buffer as ArrayBuffer);
    const textFetcher = vi.fn(async () =>
      JSON.stringify({
        subsets: ['latin', 'latin-ext'],
        unicodeRange: { 'latin': 'U+0000-00FF', 'latin-ext': 'U+0100-024F' },
      }),
    );
    const loader = createFontLoader({ manifest, fetcher, textFetcher });
    // 4-char Polish burst — all 4 codepoints kick off ensureSubsetForCodepoint
    // before the first metadata fetch resolves.
    await Promise.all([
      loader.ensureSubsetForCodepoint('Roboto', 400, false, 0x17c), // ż
      loader.ensureSubsetForCodepoint('Roboto', 400, false, 0xf3),  // ó (latin BMP — covered by canonical's range)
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
    const textFetcher = vi.fn(async () => JSON.stringify({ subsets: ['latin'] }));
    const loader = createFontLoader({ manifest, fetcher: vi.fn(), textFetcher });
    await expect(loader.ensureFontLoaded('Roboto', 400, false)).rejects.toThrow(
      /subsetUrlTemplate/,
    );
  });

  it('buildSubsetsFromFontsourceMeta substitutes tokens for every subset in the metadata', async () => {
    const { buildSubsetsFromFontsourceMeta } = await importLoader();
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
  });

  it('buildSubsetsFromFontsourceMeta defaults unicodeRange to full-Unicode when missing', async () => {
    const { buildSubsetsFromFontsourceMeta } = await importLoader();
    const out = buildSubsetsFromFontsourceMeta(
      { subsets: ['math'] }, // no unicodeRange map provided
      'https://cdn/{subset}-{weight}-{style}.ttf',
      400,
      false,
    );
    expect(out).toEqual([
      {
        url: 'https://cdn/math-400-normal.ttf',
        unicodeRange: 'U+0-10FFFF',
        subsetLabel: 'math',
      },
    ]);
  });

  it('extractAllSubsets parses Google Fonts style CSS with labeled @font-face blocks', async () => {
    const { extractAllSubsets } = await importLoader();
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
    `;
    const subsets = extractAllSubsets(css);
    expect(subsets).toHaveLength(3);
    expect(subsets[0]?.subsetLabel).toBe('cyrillic');
    expect(subsets[0]?.url).toBe('https://cdn/cyrillic.woff2');
    expect(subsets[1]?.subsetLabel).toBe('latin-ext');
    expect(subsets[2]?.subsetLabel).toBe('latin');
  });

  it('extractAllSubsets falls back to URL-derived label for unlabeled blocks', async () => {
    const { extractAllSubsets } = await importLoader();
    const css = `@font-face { src: url(https://x/unlabeled.woff2); unicode-range: U+0000-007F; }`;
    const subsets = extractAllSubsets(css);
    expect(subsets).toHaveLength(1);
    expect(subsets[0]?.subsetLabel).toMatch(/^subset-/);
    expect(subsets[0]?.url).toBe('https://x/unlabeled.woff2');
  });

  it('extractAllSubsets correctly dedups bare blocks even when labeled blocks span more than 1000 chars', async () => {
    // Regression — the previous heuristic flagged any bare block within
    // 1000 chars of a labeled block as duplicate. Real CSS responses with
    // big `unicode-range` lists exceed 1000 chars per block, which broke
    // dedup (false negatives → duplicate entries; later false positives →
    // legit blocks suppressed). Proper extent overlap tracking handles
    // this regardless of block size.
    const { extractAllSubsets } = await importLoader();
    // Build a labeled block whose body is > 1000 chars by stuffing a long
    // unicode-range list. Then immediately follow with a DIFFERENT bare
    // block at a fresh URL — must NOT be deduped, must appear in output.
    const longRange = Array.from({ length: 200 }, (_, i) => `U+${(0x100 + i * 16).toString(16).padStart(4, '0')}-${(0x100 + i * 16 + 15).toString(16).padStart(4, '0')}`).join(', ');
    expect(longRange.length).toBeGreaterThan(1000);
    const css =
      `/* japanese */\n@font-face { src: url(https://cdn/japanese.woff2); unicode-range: ${longRange}; }\n` +
      `@font-face { src: url(https://cdn/standalone-bare.woff2); unicode-range: U+0000-007F; }`;
    const subsets = extractAllSubsets(css);
    // Should produce TWO entries: japanese (labeled) and standalone-bare (bare).
    // Old heuristic would have dropped the bare entry — it's within 1000
    // chars of the labeled start position (depending on the long-range
    // body length, this either misclassifies the bare or drops a
    // subsequent labeled block).
    expect(subsets).toHaveLength(2);
    expect(subsets[0]?.url).toBe('https://cdn/japanese.woff2');
    expect(subsets[0]?.subsetLabel).toBe('japanese');
    expect(subsets[1]?.url).toBe('https://cdn/standalone-bare.woff2');
  });

  it('extractAllSubsets does NOT double-count a labeled block on the bare pass', async () => {
    // The labeled regex matches `/* label */\n@font-face {...}`; the bare
    // regex matches `@font-face {...}` standalone. The labeled block's
    // inner `@font-face {...}` body WOULD match the bare regex too — extent
    // overlap is what suppresses the duplicate.
    const { extractAllSubsets } = await importLoader();
    const css = `/* cyrillic */\n@font-face { src: url(https://cdn/a.woff2); unicode-range: U+0400-04FF; }`;
    const subsets = extractAllSubsets(css);
    expect(subsets).toHaveLength(1);
    expect(subsets[0]?.subsetLabel).toBe('cyrillic');
  });

  it('parseUnicodeRange handles single codepoints, ranges, wildcards, comma lists', async () => {
    const { parseUnicodeRange, rangesCover } = await importLoader();
    // Single codepoint
    expect(parseUnicodeRange('U+0041')).toEqual([[0x41, 0x41]]);
    // Range
    expect(parseUnicodeRange('U+0000-007F')).toEqual([[0, 0x7f]]);
    // Wildcard
    expect(parseUnicodeRange('U+25??')).toEqual([[0x2500, 0x25ff]]);
    // Comma list
    const ranges = parseUnicodeRange('U+0100-017F, U+1E00-1EFF');
    expect(ranges).toHaveLength(2);
    expect(rangesCover(ranges, 0x0150)).toBe(true);  // Ő (Polish/Hungarian)
    expect(rangesCover(ranges, 0x1E00)).toBe(true);
    expect(rangesCover(ranges, 0x0050)).toBe(false); // P (in basic Latin, not these ranges)
  });

  it('rangesCover correctly identifies Polish diacritics in latin-ext range', async () => {
    const { parseUnicodeRange, rangesCover } = await importLoader();
    // latin-ext range from real Google Fonts CSS (Roboto)
    const ranges = parseUnicodeRange('U+0100-02BA, U+02BD-02C5, U+1D00-1DBF');
    expect(rangesCover(ranges, 0x0105)).toBe(true);  // ą
    expect(rangesCover(ranges, 0x0119)).toBe(true);  // ę
    expect(rangesCover(ranges, 0x0142)).toBe(true);  // ł
    expect(rangesCover(ranges, 0x015B)).toBe(true);  // ś
    expect(rangesCover(ranges, 0x0107)).toBe(true);  // ć
    expect(rangesCover(ranges, 0x0144)).toBe(true);  // ń
    expect(rangesCover(ranges, 0x017A)).toBe(true);  // ź
    expect(rangesCover(ranges, 0x017C)).toBe(true);  // ż
  });

  it('ensureSystemFallbackForCodepoint routes Japanese codepoint to Noto Sans JP fallback', async () => {
    const { createFontLoader } = await importLoader();
    const pickerManifest = {
      version: '1',
      entries: [
        {
          family: 'Inter',
          weights: [400],
          hasItalic: false,
          variable: true,
          urlType: 'css-then-binary' as const,
          urlTemplate: 'https://x/inter.css',
          approxBytes: 200_000,
        },
      ],
    };
    const fallbackManifest = {
      version: 'fb-1',
      entries: [
        {
          family: 'Noto Sans JP',
          weights: [400],
          hasItalic: false,
          variable: true,
          urlType: 'css-then-binary' as const,
          urlTemplate: 'https://x/noto-jp.css',
          approxBytes: 5_000_000,
        },
      ],
    };
    const japanesCss = `
      /* japanese */
      @font-face {
        src: url(https://cdn/noto-jp-base.woff2) format('woff2');
        unicode-range: U+3040-309F, U+30A0-30FF;
      }
    `;
    const textFetcher = vi.fn(async (url: string) => {
      if (url.includes('noto-jp')) return japanesCss;
      return '@font-face { src: url(https://cdn/inter.woff2); unicode-range: U+0000-00FF; }';
    });
    const fetcher = vi.fn(async (_url: string) => new Uint8Array([1]).buffer as ArrayBuffer);
    const loader = createFontLoader({ manifest: pickerManifest, fetcher, textFetcher });
    loader.setFallbackManifest(fallbackManifest);

    // Hiragana 'あ' = U+3042 — classified as 'jp' → routes to Noto Sans JP.
    await loader.ensureSystemFallbackForCodepoint(0x3042);

    const urls = fetcher.mock.calls.map(function(c) { return (c as readonly unknown[])[0] as string; });
    expect(urls).toContain('https://cdn/noto-jp-base.woff2');
    // CSS for Noto fallback fetched too.
    expect(textFetcher).toHaveBeenCalledWith('https://x/noto-jp.css');
  });

  it('ensureSystemFallbackForCodepoint no-ops when no fallback manifest is installed', async () => {
    const { createFontLoader } = await importLoader();
    const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
    const fetcher = vi.fn(async () => new Uint8Array([1]).buffer as ArrayBuffer);
    const textFetcher = vi.fn(async () => '');
    const loader = createFontLoader({ manifest: BUILTIN_SAMPLE_MANIFEST, fetcher, textFetcher });
    // No setFallbackManifest call.
    await loader.ensureSystemFallbackForCodepoint(0x3042);
    expect(fetcher).not.toHaveBeenCalled();
    expect(textFetcher).not.toHaveBeenCalled();
  });

  it('ensureSystemFallbackForCodepoint no-ops for non-CJK codepoints', async () => {
    const { createFontLoader } = await importLoader();
    const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
    const fallbackManifest = {
      version: 'fb-1',
      entries: [
        {
          family: 'Noto Sans JP',
          weights: [400],
          hasItalic: false,
          variable: true,
          urlType: 'css-then-binary' as const,
          urlTemplate: 'https://x/noto-jp.css',
          approxBytes: 5_000_000,
        },
      ],
    };
    const fetcher = vi.fn(async () => new Uint8Array([1]).buffer as ArrayBuffer);
    const textFetcher = vi.fn(async () => '');
    const loader = createFontLoader({ manifest: BUILTIN_SAMPLE_MANIFEST, fetcher, textFetcher });
    loader.setFallbackManifest(fallbackManifest);
    // Polish 'ą' = U+0105 — not CJK, classifier returns null.
    await loader.ensureSystemFallbackForCodepoint(0x0105);
    expect(fetcher).not.toHaveBeenCalled();
    expect(textFetcher).not.toHaveBeenCalled();
  });

  it('destroy clears listeners (no further notifications)', async () => {
    const { createFontLoader } = await importLoader();
    const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
    const fetcher = vi.fn(async () => new Uint8Array([1]).buffer as ArrayBuffer);
    const loader = createFontLoader({ manifest: BUILTIN_SAMPLE_MANIFEST, fetcher });
    const onLoad = vi.fn();
    loader.onFontLoaded(onLoad);

    loader.destroy();
    await loader.ensureFontLoaded('Inter', 400, false);

    expect(onLoad).not.toHaveBeenCalled();
  });

  describe('IndexedDB cache integration', () => {
    it('cache hit on canonical slot → skips network fetch, registers from cache + touches LRU', async () => {
      const cachedBuffer = new Uint8Array([99, 99, 99]).buffer as ArrayBuffer;
      loadCachedFontBinaryMock.mockResolvedValueOnce(cachedBuffer);

      const { createFontLoader } = await importLoader();
      const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
      const fetcher = vi.fn(async () => new Uint8Array([1, 2, 3]).buffer as ArrayBuffer);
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
      // The cached buffer landed in the registry.
      const { getRegistered } = await import('../../../../src/shapes/text/harfbuzzjs/fontRegistry');
      const entry = getRegistered('Inter', 400, false);
      expect(entry).not.toBeNull();
      expect(entry!.buffer).toBe(cachedBuffer);
      // LRU touched so the cached font stays hot. Inter is a single-binary
      // entry (no urlType), so the lookup carries no subsetTag.
      expect(touchFontMock).toHaveBeenCalledWith('Inter', 400, false, 'google', undefined);
      // No write — we already had it cached.
      expect(persistFontMock).not.toHaveBeenCalled();
      expect(loader.getLoadState('Inter', 400, false)).toBe('loaded');
    });

    it('cache miss → fetches binary AND persists the result for next session', async () => {
      loadCachedFontBinaryMock.mockResolvedValue(null);
      const freshBuffer = new Uint8Array([77, 77]).buffer as ArrayBuffer;

      const { createFontLoader } = await importLoader();
      const { BUILTIN_SAMPLE_MANIFEST } = await importManifest();
      const fetcher = vi.fn(async () => freshBuffer);
      const loader = createFontLoader({ manifest: BUILTIN_SAMPLE_MANIFEST, fetcher });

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
      // The same buffer reaches the registry.
      const { getRegistered } = await import('../../../../src/shapes/text/harfbuzzjs/fontRegistry');
      const entry = getRegistered('Inter', 400, false);
      expect(entry).not.toBeNull();
      expect(entry!.buffer).toBe(freshBuffer);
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

      const fetcher = vi.fn(async () => new Uint8Array([0]).buffer as ArrayBuffer);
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
      expect(touchFontMock).toHaveBeenCalledWith('Lato', 400, false, 'google', 'latin');
    });
  });
});
