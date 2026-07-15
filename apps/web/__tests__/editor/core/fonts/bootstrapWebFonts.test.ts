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
  setSdfDocExtractorMock,
  setCurrentDocFontCountMock,
  attachSdfReBakeObserverMock,
  attachSubsetLoadObserverMock,
  attachFontLoadObserverMock,
  axiosGetMock,
  resolveCanvasBackendMock,
  initSdfPrewarmHostMock,
} = vi.hoisted(() => ({
  registerFontMock: vi.fn().mockResolvedValue(undefined),
  bootstrapInterFromMsdfMock: vi.fn().mockResolvedValue(undefined),
  scanDocFontsMock: vi.fn(() => [] as { family: string; weight: number; italic: boolean }[]),
  loadCachedFontsMock: vi.fn(async () => [] as unknown[]),
  touchFontMock: vi.fn().mockResolvedValue(undefined),
  createDocSdfExtractorMock: vi.fn(() => ({})),
  createFontLoaderMock: vi.fn(() => ({
    ensureFontLoaded: vi.fn().mockResolvedValue(undefined),
    destroy: vi.fn(),
  })),
  setSdfDocStrategyMock: vi.fn(),
  setSdfDocExtractorMock: vi.fn(),
  setCurrentDocFontCountMock: vi.fn(),
  // Each observer-attach mock returns a fresh unsub spy so we can assert
  // both the attach and the matching detach fired (and against which scene
  // they were originally registered).
  attachSdfReBakeObserverMock: vi.fn(() => vi.fn()),
  attachSubsetLoadObserverMock: vi.fn(() => vi.fn()),
  attachFontLoadObserverMock: vi.fn(() => vi.fn()),
  // loadDocumentFonts uses axios for the cache-miss path indirectly
  // through the font loader. Bootstrap of Inter goes through
  // `bootstrapInterFromMsdfMock` above, not axios directly in this test.
  axiosGetMock: vi.fn(() => Promise.resolve({ data: new ArrayBuffer(0) })),
  // The flip flag (engineFlip.resolveCanvasBackend). Defaults to 'pixi' in
  // beforeEach so the existing SDF-wiring assertions hold; the render-core gate
  // block below flips it to 'render-core'.
  resolveCanvasBackendMock: vi.fn(() => 'pixi' as 'pixi' | 'render-core'),
  // Spy on the prewarm init so we can assert it's gated off on render-core.
  initSdfPrewarmHostMock: vi.fn(),
}));

// Models the gate's `getSdfPrewarm()` linkage: the prewarm instance exists ONLY
// after `initSdfPrewarmHost()` ran (so on render-core, where init is gated off,
// `getSdfPrewarm()` is null → the re-bake observer is skipped). Reset per test.
let prewarmInited = false;

// Stub the renderer surface the bootstrap depends on so the test runs
// without harfbuzzjs WASM init / a real PixiJS Cache.
vi.mock('@repo/renderer', async () => {
  const actual = await vi.importActual<typeof import('@repo/renderer')>('@repo/renderer');
  return {
    ...actual,
    registerFont: registerFontMock,
    loadCachedFonts: loadCachedFontsMock,
    touchFont: touchFontMock,
    setCurrentDocFontCount: setCurrentDocFontCountMock,
    createDocSdfExtractor: createDocSdfExtractorMock,
    createFontLoader: createFontLoaderMock,
    attachSdfReBakeObserver: attachSdfReBakeObserverMock,
    attachSubsetLoadObserver: attachSubsetLoadObserverMock,
    attachFontLoadObserver: attachFontLoadObserverMock,
  };
});

// `scanDocFonts` moved to @repo/engine/nodes; the bootstrap imports it from
// there now, so the doc-scan stub lives on the engine module mock.
vi.mock('@repo/engine/nodes', async () => {
  const actual = await vi.importActual<typeof import('@repo/engine/nodes')>('@repo/engine/nodes');
  return {
    ...actual,
    scanDocFonts: scanDocFontsMock,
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
// `createDocObserverHandle` — stub it so the test runs without booting a doc.
// `getCurrentSdfDocExtractor` is consulted by the handle's dispose for the
// identity check; we wire it to the stub's last-set value via the mock so
// the dispose's "am I still the owner?" check resolves deterministically.
let currentDocExtractor: unknown = null;
vi.mock('@/features/editor/core/fonts/sdfPrewarmHost', () => ({
  initSdfPrewarmHost: () => {
    prewarmInited = true;
    initSdfPrewarmHostMock();
  },
  setSdfDocExtractor: vi.fn((e: unknown) => {
    currentDocExtractor = e;
    setSdfDocExtractorMock(e);
  }),
  getCurrentSdfDocExtractor: vi.fn(() => currentDocExtractor),
  setSdfDocStrategy: setSdfDocStrategyMock,
  // The prewarm exists only after init ran — so on render-core (init gated off)
  // this is null and the re-bake observer attach branch is skipped, exactly as
  // in production. On 'pixi' (the test default) init runs → non-null → re-bake
  // attaches, keeping the existing per-scene-rewire assertions valid.
  getSdfPrewarm: vi.fn(() => (prewarmInited ? {} : null)),
}));

// Stub the flip flag so the gate (`pixiMsdfEnabled`) is controllable per test.
vi.mock('@/features/editor/core/engine/engineFlip', () => ({
  resolveCanvasBackend: resolveCanvasBackendMock,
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
  // Each createDocSdfExtractor call returns a FRESH stub so the handle's
  // identity check can distinguish "my extractor" from a sibling's.
  createDocSdfExtractorMock.mockReset().mockImplementation(() => vi.fn(async () => new Map()));
  setSdfDocStrategyMock.mockReset();
  setSdfDocExtractorMock.mockReset();
  setCurrentDocFontCountMock.mockReset();
  currentDocExtractor = null;
  attachSdfReBakeObserverMock.mockReset().mockImplementation(() => vi.fn());
  attachSubsetLoadObserverMock.mockReset().mockImplementation(() => vi.fn());
  attachFontLoadObserverMock.mockReset().mockImplementation(() => vi.fn());
  axiosGetMock.mockClear();
  // Default backend = PixiJS so the existing SDF-wiring assertions hold; the
  // render-core gate block overrides this per test.
  resolveCanvasBackendMock.mockReset().mockReturnValue('pixi');
  initSdfPrewarmHostMock.mockReset();
  prewarmInited = false;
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

describe('loadDocumentFonts hybrid lazy load', () => {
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
        typeof import('@/features/editor/core/fonts/bootstrapWebFonts').loadDocumentFonts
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
      destroy: vi.fn(),
    });

    const { loadDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const page = makePageWithScannedFonts([{ family: 'Roboto', weight: 400, italic: false }]);
    const result = await loadDocumentFonts(page);

    expect(result.failed).toEqual([]);
    // Cache hit → registerFont called with the cached buffer + axes (default
    // `{ wght: 400 }` because the cached entry has no persisted axes —
    // current single-binary entries land here).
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
      destroy: vi.fn(),
    });

    const { loadDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const page = makePageWithScannedFonts([
      { family: 'Montserrat', weight: 700, italic: false },
    ]);
    await loadDocumentFonts(page);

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
      destroy: vi.fn(),
    });

    const { loadDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const page = makePageWithScannedFonts([{ family: 'Roboto', weight: 400, italic: false }]);
    await loadDocumentFonts(page);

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
      destroy: vi.fn(),
    });

    const { loadDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const page = makePageWithScannedFonts([{ family: 'Roboto', weight: 400, italic: false }]);
    await loadDocumentFonts(page);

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
      destroy: vi.fn(),
    });
    const { loadDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const page = makePageWithScannedFonts([{ family: 'Inter', weight: 500, italic: false }]);
    await loadDocumentFonts(page);
    expect(registerFontMock).toHaveBeenCalledTimes(1);
    expect(registerFontMock).toHaveBeenCalledWith('Inter', buffer, {
      weight: 500,
      italic: false,
      axes: { wght: 500 },
    });
  });

  it('canonical-latin entry wins deterministically over a single-binary entry on warm-cache pick', async () => {
    // When IDB enumeration returns BOTH a `subsetTag: 'latin'` and
    // a valid single-binary `subsetTag: undefined` entry for the same tuple, the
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
      destroy: vi.fn(),
    });
    const { loadDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const page = makePageWithScannedFonts([{ family: 'Roboto', weight: 400, italic: false }]);
    await loadDocumentFonts(page);
    expect(registerFontMock.mock.calls[0]?.[1]).toBe(latinBuffer);
  });
});

describe('loadDocumentFonts strategy gating', () => {
  function makePageWithScannedFonts(
    fonts: { family: string; weight: number; italic: boolean }[],
  ) {
    scanDocFontsMock.mockReturnValue(fonts);
    return {
      sceneGraph: {
        getAllNodes: () => new Map(),
        subscribeAll: () => () => {},
      } as unknown as Parameters<
        typeof import('@/features/editor/core/fonts/bootstrapWebFonts').loadDocumentFonts
      >[0]['sceneGraph'],
    };
  }

  it('selects eager-all for docs under cap', async () => {
    // jsdom has no `navigator.deviceMemory`; calculateActiveFontCap falls
    // back to 4GB → cap = 16. A single-font doc is comfortably under cap.
    vi.resetModules();
    scanDocFontsMock.mockReturnValue([{ family: 'A', weight: 400, italic: false }]);
    const { loadDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const page = makePageWithScannedFonts([{ family: 'A', weight: 400, italic: false }]);
    await loadDocumentFonts(page);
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
    const { loadDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const page = makePageWithScannedFonts(many);
    await loadDocumentFonts(page);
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
    const { loadDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const page = makePageWithScannedFonts(fonts);
    await loadDocumentFonts(page);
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

describe('loadDocumentFonts StrictMode loser-bootstrap gate (strategy + font-count)', () => {
  function makePage(fonts: { family: string; weight: number; italic: boolean }[]) {
    scanDocFontsMock.mockReturnValue(fonts);
    return {
      sceneGraph: {
        getAllNodes: () => new Map(),
        subscribeAll: () => () => {},
      } as unknown as Parameters<
        typeof import('@/features/editor/core/fonts/bootstrapWebFonts').loadDocumentFonts
      >[0]['sceneGraph'],
    };
  }
  function fakeScene(label: string) {
    return {
      getAllNodes: () => new Map(),
      subscribeAll: () => () => {},
      __label: label,
    } as unknown as Parameters<
      typeof import('@/features/editor/core/fonts/bootstrapWebFonts').createDocObserverHandle
    >[0];
  }

  it('loser resolving AFTER winner does NOT write strategy / font-count (winner owns the extractor slot)', async () => {
    // The reverse-order race for the last two unguarded shared writes. The
    // loser's fire-and-forget `loadDocumentFonts` resolves after the winner
    // already installed its own extractor + published its strategy. The
    // loser's handle reads `isCurrent() === false` (winner overwrote the
    // shared extractor slot) and bails BEFORE touching either slot.
    vi.resetModules();
    const { createDocObserverHandle, loadDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );

    // Loser attaches first, then winner overwrites the shared extractor slot
    // (mirrors `setSdfDocExtractor` last-write-wins; `getCurrentSdfDocExtractor`
    // returns the winner's after this).
    const loser = createDocObserverHandle(fakeScene('loser'));
    createDocObserverHandle(fakeScene('winner'));
    expect(loser.isCurrent()).toBe(false);

    setSdfDocStrategyMock.mockClear();
    setCurrentDocFontCountMock.mockClear();

    // Loser's late prescan — must NOT trample the winner's published slots.
    await loadDocumentFonts(makePage([{ family: 'A', weight: 400, italic: false }]), undefined, loser);

    expect(setSdfDocStrategyMock).not.toHaveBeenCalled();
    expect(setCurrentDocFontCountMock).not.toHaveBeenCalled();
  });

  it('current owner DOES write strategy / font-count', async () => {
    // Control: the still-current handle (the winner, or a lone bootstrap)
    // writes both slots — the gate only blocks losers.
    vi.resetModules();
    const { createDocObserverHandle, loadDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );

    const winner = createDocObserverHandle(fakeScene('winner'));
    expect(winner.isCurrent()).toBe(true);

    setSdfDocStrategyMock.mockClear();
    setCurrentDocFontCountMock.mockClear();

    await loadDocumentFonts(makePage([{ family: 'A', weight: 400, italic: false }]), undefined, winner);

    expect(setSdfDocStrategyMock).toHaveBeenCalledWith(
      expect.objectContaining({ strategy: 'eager-all' }),
    );
    expect(setCurrentDocFontCountMock).toHaveBeenCalledWith(1);
  });

  it('no handle (standalone caller) always writes', async () => {
    // The `handle` param is optional — standalone tests / custom callers with
    // no race context keep the original unconditional write behavior.
    vi.resetModules();
    const { loadDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );

    setSdfDocStrategyMock.mockClear();
    setCurrentDocFontCountMock.mockClear();

    await loadDocumentFonts(makePage([{ family: 'A', weight: 400, italic: false }]));

    expect(setSdfDocStrategyMock).toHaveBeenCalled();
    expect(setCurrentDocFontCountMock).toHaveBeenCalledWith(1);
  });
});

describe('createDocObserverHandle', () => {
  function fakeScene(label: string) {
    return {
      getAllNodes: () => new Map(),
      subscribeAll: () => () => {},
      __label: label,
    } as unknown as Parameters<
      typeof import('@/features/editor/core/fonts/bootstrapWebFonts').createDocObserverHandle
    >[0];
  }

  it('attaches all three observers to the initial scene on construction', async () => {
    vi.resetModules();
    const { createDocObserverHandle } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const scene = fakeScene('s1');
    createDocObserverHandle(scene);

    expect(attachSdfReBakeObserverMock).toHaveBeenCalledTimes(1);
    expect(attachSdfReBakeObserverMock.mock.calls[0]?.[0]?.scene).toBe(scene);
    expect(attachSubsetLoadObserverMock).toHaveBeenCalledTimes(1);
    expect(attachSubsetLoadObserverMock.mock.calls[0]?.[0]?.scene).toBe(scene);
    expect(attachFontLoadObserverMock).toHaveBeenCalledTimes(1);
    expect(attachFontLoadObserverMock.mock.calls[0]?.[0]?.scene).toBe(scene);
    expect(createDocSdfExtractorMock).toHaveBeenCalledWith(scene);
    expect(setSdfDocExtractorMock).toHaveBeenCalledTimes(1);
  });

  it('rewireForScene detaches prior observers and attaches fresh ones (page switch)', async () => {
    vi.resetModules();
    const reBakeUnsub1 = vi.fn();
    const subsetUnsub1 = vi.fn();
    const fontUnsub1 = vi.fn();
    const reBakeUnsub2 = vi.fn();
    const subsetUnsub2 = vi.fn();
    const fontUnsub2 = vi.fn();
    attachSdfReBakeObserverMock
      .mockImplementationOnce(() => reBakeUnsub1)
      .mockImplementationOnce(() => reBakeUnsub2);
    attachSubsetLoadObserverMock
      .mockImplementationOnce(() => subsetUnsub1)
      .mockImplementationOnce(() => subsetUnsub2);
    attachFontLoadObserverMock
      .mockImplementationOnce(() => fontUnsub1)
      .mockImplementationOnce(() => fontUnsub2);

    const { createDocObserverHandle } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const scene1 = fakeScene('s1');
    const scene2 = fakeScene('s2');

    const handle = createDocObserverHandle(scene1);
    expect(reBakeUnsub1).not.toHaveBeenCalled();

    handle.rewireForScene(scene2);
    expect(reBakeUnsub1).toHaveBeenCalledTimes(1);
    expect(subsetUnsub1).toHaveBeenCalledTimes(1);
    expect(fontUnsub1).toHaveBeenCalledTimes(1);
    expect(reBakeUnsub2).not.toHaveBeenCalled();

    expect(attachSdfReBakeObserverMock).toHaveBeenCalledTimes(2);
    expect(attachSdfReBakeObserverMock.mock.calls[1]?.[0]?.scene).toBe(scene2);
  });

  it('dispose unsubscribes observers and clears the doc extractor', async () => {
    vi.resetModules();
    const reBakeUnsub = vi.fn();
    const subsetUnsub = vi.fn();
    const fontUnsub = vi.fn();
    attachSdfReBakeObserverMock.mockImplementationOnce(() => reBakeUnsub);
    attachSubsetLoadObserverMock.mockImplementationOnce(() => subsetUnsub);
    attachFontLoadObserverMock.mockImplementationOnce(() => fontUnsub);

    const { createDocObserverHandle } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const handle = createDocObserverHandle(fakeScene('s1'));
    handle.dispose();

    expect(reBakeUnsub).toHaveBeenCalledTimes(1);
    expect(subsetUnsub).toHaveBeenCalledTimes(1);
    expect(fontUnsub).toHaveBeenCalledTimes(1);
    // Identity matched (single handle, single extractor), so dispose clears
    // the shared slot.
    expect(setSdfDocExtractorMock).toHaveBeenLastCalledWith(null);
  });

  it('dispose is idempotent across repeated calls', async () => {
    vi.resetModules();
    const reBakeUnsub = vi.fn();
    const subsetUnsub = vi.fn();
    const fontUnsub = vi.fn();
    attachSdfReBakeObserverMock.mockImplementationOnce(() => reBakeUnsub);
    attachSubsetLoadObserverMock.mockImplementationOnce(() => subsetUnsub);
    attachFontLoadObserverMock.mockImplementationOnce(() => fontUnsub);

    const { createDocObserverHandle } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const handle = createDocObserverHandle(fakeScene('s1'));
    handle.dispose();
    handle.dispose();
    expect(reBakeUnsub).toHaveBeenCalledTimes(1);
    expect(subsetUnsub).toHaveBeenCalledTimes(1);
    expect(fontUnsub).toHaveBeenCalledTimes(1);
  });

  it('subscribe / unsubscribe counts balance across a typical session (open → switch → switch → close)', async () => {
    vi.resetModules();
    const unsubs: Array<{ rebake: ReturnType<typeof vi.fn>; subset: ReturnType<typeof vi.fn>; font: ReturnType<typeof vi.fn> }> = [];
    function makeUnsubs() {
      const set = { rebake: vi.fn(), subset: vi.fn(), font: vi.fn() };
      unsubs.push(set);
      return set;
    }
    attachSdfReBakeObserverMock.mockImplementation(() => makeUnsubs().rebake);
    let i = -1;
    attachSubsetLoadObserverMock.mockImplementation(() => {
      i += 1;
      return unsubs[i]!.subset;
    });
    let j = -1;
    attachFontLoadObserverMock.mockImplementation(() => {
      j += 1;
      return unsubs[j]!.font;
    });

    const { createDocObserverHandle } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const handle = createDocObserverHandle(fakeScene('s1'));
    handle.rewireForScene(fakeScene('s2'));
    handle.rewireForScene(fakeScene('s3'));
    handle.dispose();

    expect(unsubs.length).toBe(3);
    for (const u of unsubs) {
      expect(u.rebake).toHaveBeenCalledTimes(1);
      expect(u.subset).toHaveBeenCalledTimes(1);
      expect(u.font).toHaveBeenCalledTimes(1);
    }
  });

  it('StrictMode race — loser handle disposing AFTER winner attaches leaves winner observers intact', async () => {
    // Reproduces the bug: two bootstraps run concurrently. The loser's
    // dispose must NOT detach the winner's observers (used to happen via
    // module-level singleton slots). With per-handle captured unsubs, each
    // dispose only walks its own handle's state.
    vi.resetModules();
    const loserReBakeUnsub = vi.fn();
    const loserSubsetUnsub = vi.fn();
    const loserFontUnsub = vi.fn();
    const winnerReBakeUnsub = vi.fn();
    const winnerSubsetUnsub = vi.fn();
    const winnerFontUnsub = vi.fn();
    attachSdfReBakeObserverMock
      .mockImplementationOnce(() => loserReBakeUnsub)
      .mockImplementationOnce(() => winnerReBakeUnsub);
    attachSubsetLoadObserverMock
      .mockImplementationOnce(() => loserSubsetUnsub)
      .mockImplementationOnce(() => winnerSubsetUnsub);
    attachFontLoadObserverMock
      .mockImplementationOnce(() => loserFontUnsub)
      .mockImplementationOnce(() => winnerFontUnsub);

    const { createDocObserverHandle } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    // Loser bootstrap attaches first.
    const loser = createDocObserverHandle(fakeScene('loser'));
    // Winner attaches next — overwrites the shared SDF extractor slot.
    const winner = createDocObserverHandle(fakeScene('winner'));
    // Loser's dispose runs after winner attached.
    loser.dispose();

    // CRITICAL: winner's observers MUST NOT be detached.
    expect(winnerReBakeUnsub).not.toHaveBeenCalled();
    expect(winnerSubsetUnsub).not.toHaveBeenCalled();
    expect(winnerFontUnsub).not.toHaveBeenCalled();
    // Loser's own observers ARE detached.
    expect(loserReBakeUnsub).toHaveBeenCalledTimes(1);
    expect(loserSubsetUnsub).toHaveBeenCalledTimes(1);
    expect(loserFontUnsub).toHaveBeenCalledTimes(1);
    // CRITICAL: the shared SDF extractor slot must NOT be cleared — winner
    // is still the owner. Identity check passed.
    const lastSetCall =
      setSdfDocExtractorMock.mock.calls[setSdfDocExtractorMock.mock.calls.length - 1];
    expect(lastSetCall?.[0]).not.toBeNull();

    // Winner's dispose still works.
    winner.dispose();
    expect(winnerReBakeUnsub).toHaveBeenCalledTimes(1);
    expect(winnerSubsetUnsub).toHaveBeenCalledTimes(1);
    expect(winnerFontUnsub).toHaveBeenCalledTimes(1);
    // Now the extractor slot IS cleared (winner was the owner).
    expect(setSdfDocExtractorMock).toHaveBeenLastCalledWith(null);
  });
});

describe('render-core backend gates the MSDF / SDF pipeline (TODO retire-pixi)', () => {
  function fakeScene(label: string) {
    return {
      getAllNodes: () => new Map(),
      subscribeAll: () => () => {},
      __label: label,
    } as unknown as Parameters<
      typeof import('@/features/editor/core/fonts/bootstrapWebFonts').createDocObserverHandle
    >[0];
  }
  function makePage(fonts: { family: string; weight: number; italic: boolean }[]) {
    scanDocFontsMock.mockReturnValue(fonts);
    return {
      sceneGraph: {
        getAllNodes: () => new Map(),
        subscribeAll: () => () => {},
      } as unknown as Parameters<
        typeof import('@/features/editor/core/fonts/bootstrapWebFonts').loadDocumentFonts
      >[0]['sceneGraph'],
    };
  }

  it('createDocObserverHandle: no prewarm + no re-bake/subset observers, but font-load + extractor stay wired', async () => {
    vi.resetModules();
    resolveCanvasBackendMock.mockReturnValue('render-core');
    const { createDocObserverHandle } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    const scene = fakeScene('rc');
    createDocObserverHandle(scene);

    // The expensive PixiJS-only MSDF pipeline is OFF on render-core.
    expect(initSdfPrewarmHostMock).not.toHaveBeenCalled();
    expect(attachSdfReBakeObserverMock).not.toHaveBeenCalled(); // prewarm null → branch skipped
    expect(attachSubsetLoadObserverMock).not.toHaveBeenCalled(); // gated off
    // The byte-bus font-load observer + the extractor (for isCurrent()) stay ON
    // — render-core needs the bytes, and the StrictMode identity guard still works.
    expect(attachFontLoadObserverMock).toHaveBeenCalledTimes(1);
    expect(attachFontLoadObserverMock.mock.calls[0]?.[0]?.scene).toBe(scene);
    expect(setSdfDocExtractorMock).toHaveBeenCalledTimes(1);
  });

  it('loadDocumentFonts: writes the harfbuzz font-count (both backends) but NOT the bake strategy', async () => {
    vi.resetModules();
    resolveCanvasBackendMock.mockReturnValue('render-core');
    const { loadDocumentFonts } = await import(
      '@/features/editor/core/fonts/bootstrapWebFonts'
    );
    await loadDocumentFonts(makePage([{ family: 'A', weight: 400, italic: false }]));

    expect(setCurrentDocFontCountMock).toHaveBeenCalledWith(1); // harfbuzz LRU — both backends
    expect(setSdfDocStrategyMock).not.toHaveBeenCalled(); // drives the msdfgen prewarm — PixiJS-only
  });

  it('bootstrapBundledFonts: still registers Inter (byte bus) but never spins up the prewarm', async () => {
    vi.resetModules();
    resolveCanvasBackendMock.mockReturnValue('render-core');
    const bootstrapBundledFonts = (
      await import('@/features/editor/core/fonts/bootstrapWebFonts')
    ).bootstrapBundledFonts;
    await bootstrapBundledFonts();

    expect(bootstrapInterFromMsdfMock).toHaveBeenCalled(); // Inter bytes reach Skia via registration
    expect(initSdfPrewarmHostMock).not.toHaveBeenCalled(); // no msdfgen worker / WASM fetch
  });
});
