import { describe, it, expect, vi, beforeEach } from 'vitest';

// Hoisted mocks — `vi.mock` calls are lifted to the top of the file, so any
// `vi.fn()` referenced inside the factory must be declared in `vi.hoisted`.
const {
  registerFontMock,
  preloadCanvasKitMock,
  bootstrapMsdfFontsMock,
  scanDocFontsMock,
  loadCachedFontsMock,
  touchFontMock,
  createDocSdfExtractorMock,
  createFontLoaderMock,
  axiosGetMock,
} = vi.hoisted(() => ({
  registerFontMock: vi.fn().mockResolvedValue(undefined),
  preloadCanvasKitMock: vi.fn().mockResolvedValue(undefined),
  bootstrapMsdfFontsMock: vi.fn().mockResolvedValue(undefined),
  scanDocFontsMock: vi.fn(() => [] as { family: string; weight: number; italic: boolean }[]),
  loadCachedFontsMock: vi.fn(async () => [] as unknown[]),
  touchFontMock: vi.fn().mockResolvedValue(undefined),
  createDocSdfExtractorMock: vi.fn(() => ({})),
  createFontLoaderMock: vi.fn(() => ({
    ensureFontLoaded: vi.fn().mockResolvedValue(undefined),
    setFallbackManifest: vi.fn(),
    destroy: vi.fn(),
  })),
  // Bundled font fetch goes through axios — stub the default export's `get`
  // method so the bootstrap registers an empty ArrayBuffer and hands it to
  // the mocked `registerFont` above.
  axiosGetMock: vi.fn(() => Promise.resolve({ data: new ArrayBuffer(0) })),
}));

// The CanvasKit bootstrap delegates the actual binary fetch + Skia
// MakeTypefaceFromData dance to `@repo/renderer`. Stub the renderer surface
// it depends on so the test runs without a real CanvasKit instance.
vi.mock('@repo/renderer', async () => {
  const actual = await vi.importActual<typeof import('@repo/renderer')>('@repo/renderer');
  return {
    ...actual,
    registerFont: registerFontMock,
    preloadCanvasKit: preloadCanvasKitMock,
    scanDocFonts: scanDocFontsMock,
    loadCachedFonts: loadCachedFontsMock,
    touchFont: touchFontMock,
    createDocSdfExtractor: createDocSdfExtractorMock,
    createFontLoader: createFontLoaderMock,
  };
});

// Stub the MSDF bootstrap module — assert that `bootstrapCanvasKitFonts`
// fires it as part of the boot sequence.
vi.mock('@/features/editor/core/fonts/bootstrapMsdfFonts', () => ({
  bootstrapMsdfFonts: bootstrapMsdfFontsMock,
}));

// Stub the SDF prewarm host — its real implementation calls `new Worker(...)`
// which is undefined in vitest's node environment for this unit project.
// The wiring itself is exercised by sdfPrewarmHost's own tests; here we only
// care that bootstrapCanvasKitFonts kicks off the MSDF chain correctly.
// `setSdfDocExtractor` is exposed on the same module and consumed by
// `bootstrapDocumentFonts` — stub it so the test runs without booting a doc.
vi.mock('@/features/editor/core/fonts/sdfPrewarmHost', () => ({
  initSdfPrewarmHost: vi.fn(),
  setSdfDocExtractor: vi.fn(),
  // Returning null short-circuits the rebake-observer attach in
  // bootstrapDocumentFonts — fine for this test which only exercises
  // the bundled-font registration path, not the observer wiring.
  getSdfPrewarm: vi.fn(() => null),
}));

// `import axios from 'axios'` resolves through the module's `default`
// export. Two consumers in the bundle:
//   - apps/web's bootstrapCanvasKitFonts calls `axios.get(...)`.
//   - @repo/renderer/fontLoader calls `axios.create({ timeout })` to make
//     its OWN per-instance client, then `.get(...)` on that.
// Both flow through `axiosGetMock` here — `create` returns the same shape
// the consumer sees. `axiosGetMock` is hoisted alongside the renderer mocks
// above so it's resolved when this factory runs.
vi.mock('axios', () => {
  const instance = { get: axiosGetMock };
  return { default: { ...instance, create: () => instance } };
});

// Dynamic import — `bootstrapCanvasKitFonts` memoises its in-flight promise
// on module scope, so `vi.resetModules()` between tests is what makes each
// spec's "first call" actually first.
async function loadFresh() {
  vi.resetModules();
  return (await import('@/features/editor/core/fonts/bootstrapCanvasKitFonts')).bootstrapCanvasKitFonts;
}

beforeEach(() => {
  registerFontMock.mockReset().mockResolvedValue(undefined);
  preloadCanvasKitMock.mockReset().mockResolvedValue(undefined);
  bootstrapMsdfFontsMock.mockReset().mockResolvedValue(undefined);
  scanDocFontsMock.mockReset().mockReturnValue([]);
  loadCachedFontsMock.mockReset().mockResolvedValue([]);
  touchFontMock.mockReset().mockResolvedValue(undefined);
  createDocSdfExtractorMock.mockReset().mockReturnValue({});
  axiosGetMock.mockClear();
});

describe('bootstrapCanvasKitFonts integration with MSDF bootstrap', () => {
  it('triggers bootstrapMsdfFonts as part of bootstrap (fire-and-forget, non-blocking)', async () => {
    const bootstrapCanvasKitFonts = await loadFresh();
    await bootstrapCanvasKitFonts();
    expect(bootstrapMsdfFontsMock).toHaveBeenCalled();
  });

  it('does not let a rejected MSDF bootstrap block CanvasKit bootstrap resolution', async () => {
    bootstrapMsdfFontsMock.mockRejectedValueOnce(new Error('msdf fetch failed'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bootstrapCanvasKitFonts = await loadFresh();

    // Must resolve (not reject) — MSDF failure is non-fatal.
    await expect(bootstrapCanvasKitFonts()).resolves.toBeUndefined();
    // Give the unhandled `.catch` handler a tick to fire.
    await new Promise((r) => setTimeout(r, 0));
    expect(bootstrapMsdfFontsMock).toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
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
        typeof import('@/features/editor/core/fonts/bootstrapCanvasKitFonts').bootstrapDocumentFonts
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
      '@/features/editor/core/fonts/bootstrapCanvasKitFonts'
    );
    const page = makePageWithScannedFonts([{ family: 'Roboto', weight: 400, italic: false }]);
    const result = await bootstrapDocumentFonts(page);

    expect(result.failed).toEqual([]);
    // Cache hit → registerFont called with the cached buffer.
    expect(registerFontMock).toHaveBeenCalledTimes(1);
    expect(registerFontMock).toHaveBeenCalledWith('Roboto', robotoBuffer, {
      weight: 400,
      italic: false,
    });
    // Loader fetch skipped entirely for the cached tuple.
    expect(ensureFontLoadedMock).not.toHaveBeenCalled();
    // LRU touch fired so the cached font stays hot.
    expect(touchFontMock).toHaveBeenCalledWith('Roboto', 400, false, 'google');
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
      '@/features/editor/core/fonts/bootstrapCanvasKitFonts'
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
});
