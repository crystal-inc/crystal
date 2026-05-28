import { describe, it, expect, vi, beforeEach } from 'vitest';

// Hoisted mocks — `vi.mock` calls are lifted to the top of the file, so any
// `vi.fn()` referenced inside the factory must be declared in `vi.hoisted`.
const {
  registerFontMock,
  bootstrapInterFromMsdfMock,
  scanDocFontsMock,
  loadCachedFontsMock,
  touchFontMock,
  createDocSdfExtractorMock,
  createFontLoaderMock,
  setSdfDocStrategyMock,
  axiosGetMock,
} = vi.hoisted(() => ({
  registerFontMock: vi.fn().mockResolvedValue(undefined),
  bootstrapInterFromMsdfMock: vi.fn().mockResolvedValue(undefined),
  scanDocFontsMock: vi.fn(() => [] as { family: string; weight: number; italic: boolean }[]),
  loadCachedFontsMock: vi.fn(async () => [] as unknown[]),
  touchFontMock: vi.fn().mockResolvedValue(undefined),
  createDocSdfExtractorMock: vi.fn(() => ({})),
  createFontLoaderMock: vi.fn(() => ({
    ensureFontLoaded: vi.fn().mockResolvedValue(undefined),
    setFallbackManifest: vi.fn(),
    destroy: vi.fn(),
  })),
  setSdfDocStrategyMock: vi.fn(),
  // bootstrapDocumentFonts uses axios for the cache-miss path indirectly
  // through the font loader. Bootstrap of Inter goes through
  // `bootstrapInterFromMsdfMock` above, not axios directly in this test.
  axiosGetMock: vi.fn(() => Promise.resolve({ data: new ArrayBuffer(0) })),
}));

// Stub the renderer surface the bootstrap depends on so the test runs
// without harfbuzzjs WASM init / a real PixiJS Cache.
vi.mock('@repo/renderer', async () => {
  const actual = await vi.importActual<typeof import('@repo/renderer')>('@repo/renderer');
  return {
    ...actual,
    registerFont: registerFontMock,
    scanDocFonts: scanDocFontsMock,
    loadCachedFonts: loadCachedFontsMock,
    touchFont: touchFontMock,
    createDocSdfExtractor: createDocSdfExtractorMock,
    createFontLoader: createFontLoaderMock,
  };
});

// Stub the Inter bootstrap module — assert that `bootstrapBundledFonts`
// fires it as part of the boot sequence.
vi.mock('@/features/editor/core/fonts/bootstrapInterFromMsdf', () => ({
  bootstrapInterFromMsdf: bootstrapInterFromMsdfMock,
}));

// Stub the SDF prewarm host — its real implementation calls `new Worker(...)`
// which is undefined in vitest's node environment for this unit project.
// The wiring itself is exercised by sdfPrewarmHost's own tests; here we only
// care that bootstrapBundledFonts kicks off the MSDF chain correctly.
// `setSdfDocExtractor` is exposed on the same module and consumed by
// `bootstrapDocumentFonts` — stub it so the test runs without booting a doc.
vi.mock('@/features/editor/core/fonts/sdfPrewarmHost', () => ({
  initSdfPrewarmHost: vi.fn(),
  setSdfDocExtractor: vi.fn(),
  setSdfDocStrategy: setSdfDocStrategyMock,
  // Returning null short-circuits the rebake-observer attach in
  // bootstrapDocumentFonts — fine for this test which only exercises
  // the bundled-font registration path, not the observer wiring.
  getSdfPrewarm: vi.fn(() => null),
}));

// `import axios from 'axios'` resolves through the module's `default`
// export. Two consumers in the bundle:
//   - apps/web's bootstrapWebFonts calls `axios.get(...)`.
//   - @repo/renderer/fontLoader calls `axios.create({ timeout })` to make
//     its OWN per-instance client, then `.get(...)` on that.
// Both flow through `axiosGetMock` here — `create` returns the same shape
// the consumer sees. `axiosGetMock` is hoisted alongside the renderer mocks
// above so it's resolved when this factory runs.
vi.mock('axios', () => {
  const instance = { get: axiosGetMock };
  return { default: { ...instance, create: () => instance } };
});

// Dynamic import — `bootstrapBundledFonts` memoises its in-flight promise
// on module scope, so `vi.resetModules()` between tests is what makes each
// spec's "first call" actually first.
async function loadFresh() {
  vi.resetModules();
  return (await import('@/features/editor/core/fonts/bootstrapWebFonts')).bootstrapBundledFonts;
}

beforeEach(() => {
  registerFontMock.mockReset().mockResolvedValue(undefined);
  bootstrapInterFromMsdfMock.mockReset().mockResolvedValue(undefined);
  scanDocFontsMock.mockReset().mockReturnValue([]);
  loadCachedFontsMock.mockReset().mockResolvedValue([]);
  touchFontMock.mockReset().mockResolvedValue(undefined);
  createDocSdfExtractorMock.mockReset().mockReturnValue({});
  setSdfDocStrategyMock.mockReset();
  axiosGetMock.mockClear();
});

describe('bootstrapBundledFonts integration with Inter MSDF bootstrap', () => {
  it('triggers bootstrapInterFromMsdf as part of bootstrap', async () => {
    const bootstrapBundledFonts = await loadFresh();
    await bootstrapBundledFonts();
    expect(bootstrapInterFromMsdfMock).toHaveBeenCalled();
  });

  it('rejects when Inter bootstrap fails — bundled font registration is required', async () => {
    bootstrapInterFromMsdfMock.mockRejectedValueOnce(new Error('atlas fetch failed'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bootstrapBundledFonts = await loadFresh();

    await expect(bootstrapBundledFonts()).rejects.toThrow(/atlas fetch failed/);
    expect(bootstrapInterFromMsdfMock).toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});

describe('bootstrapDocumentFonts hybrid lazy load', () => {
  function makePageWithScannedFonts(
    fonts: { family: string; weight: number; italic: boolean }[],
  ) {
    scanDocFontsMock.mockReturnValue(fonts);
    return {
      sceneGraph: {
        getAllNodes: () => new Map(),
        // `attachSubsetLoadObserver` subscribes here on doc bootstrap.
        // Stub returns a no-op unsubscribe so the test runs without
        // exercising the observer's mutation-driven probe loop.
        subscribeAll: () => () => {},
      } as unknown as Parameters<
        typeof import('@/features/editor/core/fonts/bootstrapWebFonts').bootstrapDocumentFonts
      >[0]['sceneGraph'],
    };
  }

  it('doc-used font present in cache → registers eagerly with cached TTF, no loader fetch', async () => {
    vi.resetModules();
    const robotoBuffer = new Uint8Array([0xab, 0xcd]).buffer as ArrayBuffer;
    loadCachedFontsMock.mockResolvedValueOnce([
      {
        family: 'Roboto',
        weight: 400,
        italic: false,
        ttf: robotoBuffer,
        lastUsed: 12_345,
        source: 'google',
      },
    ]);
    const ensureFontLoadedMock = vi.fn().mockResolvedValue(undefined);
    createFontLoaderMock.mockReturnValueOnce({
      ensureFontLoaded: ensureFontLoadedMock,
      setFallbackManifest: vi.fn(),
      destroy: vi.fn(),
    });

    const { bootstrapDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const page = makePageWithScannedFonts([{ family: 'Roboto', weight: 400, italic: false }]);
    const result = await bootstrapDocumentFonts(page);

    expect(result.failed).toEqual([]);
    // Cache hit → registerFont called with the cached buffer + axes (default
    // `{ wght: 400 }` because the cached entry has no persisted axes —
    // legacy entries pre-Issue 5 land here).
    expect(registerFontMock).toHaveBeenCalledTimes(1);
    expect(registerFontMock).toHaveBeenCalledWith('Roboto', robotoBuffer, {
      weight: 400,
      italic: false,
      axes: { wght: 400 },
    });
    // Loader fetch skipped entirely for the cached tuple.
    expect(ensureFontLoadedMock).not.toHaveBeenCalled();
    // LRU touch fired so the cached font stays hot. `undefined` subsetTag
    // because the cached entry is a single-binary (Inter-style) font.
    expect(touchFontMock).toHaveBeenCalledWith('Roboto', 400, false, 'google', undefined);
  });

  it('doc-used font NOT in cache → falls through to loader fetch path', async () => {
    vi.resetModules();
    loadCachedFontsMock.mockResolvedValueOnce([]); // empty cache
    const ensureFontLoadedMock = vi.fn().mockResolvedValue(undefined);
    createFontLoaderMock.mockReturnValueOnce({
      ensureFontLoaded: ensureFontLoadedMock,
      setFallbackManifest: vi.fn(),
      destroy: vi.fn(),
    });

    const { bootstrapDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const page = makePageWithScannedFonts([
      { family: 'Montserrat', weight: 700, italic: false },
    ]);
    await bootstrapDocumentFonts(page);

    // Loader was asked to fetch.
    expect(ensureFontLoadedMock).toHaveBeenCalledWith('Montserrat', 700, false);
    // No eager registerFont because cache had nothing for this tuple.
    expect(registerFontMock).not.toHaveBeenCalled();
    expect(touchFontMock).not.toHaveBeenCalled();
  });

  it('multi-subset cached font → registers ONCE with the canonical latin payload', async () => {
    // Task 7 persists every fetched subset as its own IDB entry keyed by
    // subsetTag. The warm-cache loop must pick the canonical (`'latin'`)
    // payload deterministically — without filtering, last-write-wins on
    // the tuple Map made which buffer reached `registerFont` depend on
    // IDB getAll() iteration order.
    vi.resetModules();
    const latinBuffer = new Uint8Array([0x01, 0x02]).buffer as ArrayBuffer;
    const cyrillicBuffer = new Uint8Array([0x03, 0x04]).buffer as ArrayBuffer;
    // Order with cyrillic LAST so a naive Map.set would clobber the latin
    // entry — this is the exact race the filter is preventing.
    loadCachedFontsMock.mockResolvedValueOnce([
      {
        family: 'Roboto',
        weight: 400,
        italic: false,
        ttf: latinBuffer,
        lastUsed: 12_345,
        source: 'google',
        subsetTag: 'latin',
      },
      {
        family: 'Roboto',
        weight: 400,
        italic: false,
        ttf: cyrillicBuffer,
        lastUsed: 12_346,
        source: 'google',
        subsetTag: 'cyrillic',
      },
    ]);
    const ensureFontLoadedMock = vi.fn().mockResolvedValue(undefined);
    createFontLoaderMock.mockReturnValueOnce({
      ensureFontLoaded: ensureFontLoadedMock,
      setFallbackManifest: vi.fn(),
      destroy: vi.fn(),
    });

    const { bootstrapDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const page = makePageWithScannedFonts([{ family: 'Roboto', weight: 400, italic: false }]);
    await bootstrapDocumentFonts(page);

    expect(registerFontMock).toHaveBeenCalledTimes(1);
    expect(registerFontMock).toHaveBeenCalledWith('Roboto', latinBuffer, {
      weight: 400,
      italic: false,
      axes: { wght: 400 },
    });
    // Strict identity check: with the warm-cache filter, the latin buffer
    // is reached via deterministic lookup (not iteration order). Without
    // the filter, last-write-wins in the tuple Map would land cyrillic
    // here instead — so this assertion is what proves the fix.
    expect(registerFontMock.mock.calls[0][1]).toBe(latinBuffer);
    expect(ensureFontLoadedMock).not.toHaveBeenCalled();
    // LRU touch carries the canonical 'latin' subsetTag so the IDB key
    // lookup matches the persisted entry — without it `touchFont` would
    // build a key with empty subsetTag, `get(key)` would miss, and the
    // LRU `lastUsed` bump would silently no-op for every warm-cached
    // multi-subset font.
    expect(touchFontMock).toHaveBeenCalledWith('Roboto', 400, false, 'google', 'latin');
  });

  it('only non-canonical subsets cached → falls through to loader (latin not yet fetched)', async () => {
    // If only a non-latin subset is persisted (latin never landed), the
    // warm-cache path must NOT register that binary as canonical. The
    // loader handles fetching the latin subset; the deferred-subset path
    // already covers the cyrillic-only buffer for later codepoints.
    vi.resetModules();
    const cyrillicBuffer = new Uint8Array([0x03, 0x04]).buffer as ArrayBuffer;
    loadCachedFontsMock.mockResolvedValueOnce([
      {
        family: 'Roboto',
        weight: 400,
        italic: false,
        ttf: cyrillicBuffer,
        lastUsed: 12_346,
        source: 'google',
        subsetTag: 'cyrillic',
      },
    ]);
    const ensureFontLoadedMock = vi.fn().mockResolvedValue(undefined);
    createFontLoaderMock.mockReturnValueOnce({
      ensureFontLoaded: ensureFontLoadedMock,
      setFallbackManifest: vi.fn(),
      destroy: vi.fn(),
    });

    const { bootstrapDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const page = makePageWithScannedFonts([{ family: 'Roboto', weight: 400, italic: false }]);
    await bootstrapDocumentFonts(page);

    expect(registerFontMock).not.toHaveBeenCalled();
    expect(ensureFontLoadedMock).toHaveBeenCalledWith('Roboto', 400, false);
  });

  it('preserves persisted axes on cached-binary registration (variable font round-trip)', async () => {
    // Issue 5: cached binary persisted with explicit axes (e.g. a variable
    // font registered at wght=500) must replay those axes on register —
    // otherwise the renderer falls back to the font's default weight.
    vi.resetModules();
    const buffer = new Uint8Array([0x10, 0x20]).buffer as ArrayBuffer;
    loadCachedFontsMock.mockResolvedValueOnce([
      {
        family: 'Inter',
        weight: 500,
        italic: false,
        ttf: buffer,
        lastUsed: 1,
        source: 'google',
        axes: { wght: 500 },
      },
    ]);
    const ensureFontLoadedMock = vi.fn().mockResolvedValue(undefined);
    createFontLoaderMock.mockReturnValueOnce({
      ensureFontLoaded: ensureFontLoadedMock,
      setFallbackManifest: vi.fn(),
      destroy: vi.fn(),
    });
    const { bootstrapDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const page = makePageWithScannedFonts([{ family: 'Inter', weight: 500, italic: false }]);
    await bootstrapDocumentFonts(page);
    expect(registerFontMock).toHaveBeenCalledTimes(1);
    expect(registerFontMock).toHaveBeenCalledWith('Inter', buffer, {
      weight: 500,
      italic: false,
      axes: { wght: 500 },
    });
  });

  it('canonical-latin entry wins deterministically over a legacy undefined entry on warm-cache pick', async () => {
    // Issue 6: when IDB enumeration returns BOTH a `subsetTag: 'latin'` and
    // a legacy `subsetTag: undefined` entry for the same tuple, the
    // two-pass loader must prefer 'latin' regardless of which appears
    // first in the iterator.
    vi.resetModules();
    const latinBuffer = new Uint8Array([0xa1]).buffer as ArrayBuffer;
    const undefinedBuffer = new Uint8Array([0xa2]).buffer as ArrayBuffer;
    // Order with UNDEFINED FIRST — the previous single-pass loop would have
    // accepted the undefined entry, then accepted 'latin' (last-write
    // overwriting), but if iteration ran the other way the wrong binary
    // would land. The two-pass code is deterministic regardless of order.
    loadCachedFontsMock.mockResolvedValueOnce([
      {
        family: 'Roboto',
        weight: 400,
        italic: false,
        ttf: undefinedBuffer,
        lastUsed: 1,
        source: 'google',
      },
      {
        family: 'Roboto',
        weight: 400,
        italic: false,
        ttf: latinBuffer,
        lastUsed: 2,
        source: 'google',
        subsetTag: 'latin',
      },
    ]);
    const ensureFontLoadedMock = vi.fn().mockResolvedValue(undefined);
    createFontLoaderMock.mockReturnValueOnce({
      ensureFontLoaded: ensureFontLoadedMock,
      setFallbackManifest: vi.fn(),
      destroy: vi.fn(),
    });
    const { bootstrapDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const page = makePageWithScannedFonts([{ family: 'Roboto', weight: 400, italic: false }]);
    await bootstrapDocumentFonts(page);
    expect(registerFontMock.mock.calls[0]?.[1]).toBe(latinBuffer);
  });
});

describe('bootstrapDocumentFonts strategy gating', () => {
  function makePageWithScannedFonts(
    fonts: { family: string; weight: number; italic: boolean }[],
  ) {
    scanDocFontsMock.mockReturnValue(fonts);
    return {
      sceneGraph: {
        getAllNodes: () => new Map(),
        subscribeAll: () => () => {},
      } as unknown as Parameters<
        typeof import('@/features/editor/core/fonts/bootstrapWebFonts').bootstrapDocumentFonts
      >[0]['sceneGraph'],
    };
  }

  it('selects eager-all for docs under cap', async () => {
    // jsdom has no `navigator.deviceMemory`; calculateActiveFontCap falls
    // back to 4GB → cap = 16. A single-font doc is comfortably under cap.
    vi.resetModules();
    scanDocFontsMock.mockReturnValue([{ family: 'A', weight: 400, italic: false }]);
    const { bootstrapDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const page = makePageWithScannedFonts([{ family: 'A', weight: 400, italic: false }]);
    await bootstrapDocumentFonts(page);
    expect(setSdfDocStrategyMock).toHaveBeenCalledWith(
      expect.objectContaining({ strategy: 'eager-all' }),
    );
  });

  it('selects lazy-all for docs with > 2× cap fonts and emits a console warning', async () => {
    // cap = 16 under jsdom fallback; 60 distinct tuples blows past 2×.
    vi.resetModules();
    const many = Array.from({ length: 60 }, (_, i) => ({
      family: `F${i}`,
      weight: 400,
      italic: false,
    }));
    scanDocFontsMock.mockReturnValue(many);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { bootstrapDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const page = makePageWithScannedFonts(many);
    await bootstrapDocumentFonts(page);
    expect(setSdfDocStrategyMock).toHaveBeenCalledWith(
      expect.objectContaining({ strategy: 'lazy-all' }),
    );
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('selects eager-top-n for docs between cap and 2× cap, populating topNFamilies', async () => {
    // cap = 16; 20 distinct tuples sits in the (cap, 2*cap] band.
    vi.resetModules();
    const fonts = Array.from({ length: 20 }, (_, i) => ({
      family: `F${i}`,
      weight: 400,
      italic: false,
    }));
    scanDocFontsMock.mockReturnValue(fonts);
    const { bootstrapDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const page = makePageWithScannedFonts(fonts);
    await bootstrapDocumentFonts(page);
    const call = setSdfDocStrategyMock.mock.calls.at(-1)?.[0] as
      | { strategy: string; topNFamilies?: Set<string> }
      | undefined;
    expect(call?.strategy).toBe('eager-top-n');
    // v1 ranking is scan order; first `cap` families land in the eager set.
    expect(call?.topNFamilies?.size).toBe(16);
    expect(call?.topNFamilies?.has('F0')).toBe(true);
    expect(call?.topNFamilies?.has('F15')).toBe(true);
    expect(call?.topNFamilies?.has('F16')).toBe(false);
  });
});
