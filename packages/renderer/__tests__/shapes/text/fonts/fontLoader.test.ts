import { describe, it, expect, beforeEach, vi } from 'vitest';

type FakeTypeface = { delete: ReturnType<typeof vi.fn> };
type FakeFontFace = { family: string; load: ReturnType<typeof vi.fn> };

let makeTypeface: ReturnType<typeof vi.fn>;
let fontFaceCtor: ReturnType<typeof vi.fn>;
let documentFontsAdd: ReturnType<typeof vi.fn>;
let documentFontsDelete: ReturnType<typeof vi.fn>;

async function importLoader() {
  return import('../../../../src/shapes/text/fonts/fontLoader');
}

async function importManifest() {
  return import('../../../../src/shapes/text/fonts/manifest');
}

describe('FontLoader', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock('canvaskit-wasm');
    vi.doUnmock('canvaskit-wasm/bin/canvaskit.wasm?url');

    makeTypeface = vi.fn((): FakeTypeface => ({ delete: vi.fn() }));
    const fakeCanvasKit = { Typeface: { MakeTypefaceFromData: makeTypeface } };
    vi.doMock('canvaskit-wasm', () => ({ default: vi.fn(async () => fakeCanvasKit) }));
    vi.doMock('canvaskit-wasm/bin/canvaskit.wasm?url', () => ({ default: '/mock/canvaskit.wasm' }));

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
    expect(urls).toContain('https://fonts.example.com/georgia/400-normal.woff2');
    expect(urls).toContain('https://fonts.example.com/georgia/700-italic.woff2');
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
      /contained no src: url\(\.\.\.\) declaration/,
    );
    expect(fetcher).not.toHaveBeenCalled();
    expect(loader.getLoadState('BrokenFont', 400, false)).toBe('failed');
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
});
