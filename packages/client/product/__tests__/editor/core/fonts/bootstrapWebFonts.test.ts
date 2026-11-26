import { describe, it, expect, vi, beforeEach } from 'vitest';

// Hoisted mocks — `vi.mock` calls are lifted to the top of the file, so any
// `vi.fn()` referenced inside the factory must be declared in `vi.hoisted`.
const {
  registerFontMock,
  scanDocFontsMock,
  loadCachedFontsMock,
  touchFontMock,
  createFontLoaderMock,
  setCurrentDocFontCountMock,
  attachFontLoadObserverMock,
  axiosGetMock,
} = vi.hoisted(() => ({
  registerFontMock: vi.fn().mockResolvedValue(undefined),
  scanDocFontsMock: vi.fn(
    () => [] as { family: string; weight: number; italic: boolean }[],
  ),
  loadCachedFontsMock: vi.fn(
    async (
      _required?: readonly { family: string; weight: number; italic: boolean }[],
    ) => [] as unknown[],
  ),
  touchFontMock: vi.fn().mockResolvedValue(undefined),
  createFontLoaderMock: vi.fn(() => ({
    ensureFontLoaded: vi.fn().mockResolvedValue(undefined),
    destroy: vi.fn(),
  })),
  setCurrentDocFontCountMock: vi.fn(),
  // Each observer-attach mock returns a fresh unsub spy so we can assert
  // both the attach and the matching detach fired (and against which scene
  // they were originally registered).
  // The `opts` parameter is typed (rather than left implicit) so the specs can
  // read `mock.calls[i][0].scene` back off the recorded arguments.
  attachFontLoadObserverMock: vi.fn(
    (_opts: {
      scene: unknown;
      loader?: {
        ensureFontLoaded: (
          family: string,
          weight: number,
          italic: boolean,
        ) => Promise<void>;
      };
      initialUsages?: readonly unknown[];
    }) => vi.fn(),
  ),
  // `bootstrapBundledFonts` fetches the two Inter variable TTFs and the one
  // curated text-fallback TTF with axios;
  // `@repo/renderer/fontLoader` also uses axios for the doc-scan cache-miss
  // path. Both flow through this stub.
  axiosGetMock: vi.fn(() => Promise.resolve({ data: new ArrayBuffer(8) })),
}));

// Stub the renderer surface the bootstrap depends on so the test runs without
// a real font fetch or live browser font registration. `loadHarfBuzz` is left real —
// harfbuzzjs runs in node — so `bootstrapBundledFonts` resolves its
// belt-and-braces `await hbPromise`.
vi.mock('@repo/renderer', async () => {
  const actual =
    await vi.importActual<typeof import('@repo/renderer')>('@repo/renderer');
  return {
    ...actual,
    registerFont: registerFontMock,
    loadCachedFonts: loadCachedFontsMock,
    touchFont: touchFontMock,
    setCurrentDocFontCount: setCurrentDocFontCountMock,
    createFontLoader: createFontLoaderMock,
    attachFontLoadObserver: attachFontLoadObserverMock,
  };
});

// `scanDocFonts` lives in @repo/engine/nodes; the bootstrap imports it from
// there, so the doc-scan stub lives on the engine module mock.
vi.mock('@repo/engine/nodes', async () => {
  const actual =
    await vi.importActual<typeof import('@repo/engine/nodes')>(
      '@repo/engine/nodes',
    );
  return {
    ...actual,
    scanDocFonts: scanDocFontsMock,
  };
});

// The bundled Inter TTFs are imported as `?url` strings. Stub them so the test
// doesn't depend on vitest's asset resolution — axios (mocked below) never
// actually fetches them anyway.
vi.mock('@/assets/fonts/InterVariable.ttf?url', () => ({
  default: '/inter.ttf',
}));
vi.mock('@/assets/fonts/InterVariable-Italic.ttf?url', () => ({
  default: '/inter-italic.ttf',
}));
vi.mock('@/assets/fonts/NotoSansArabic-Regular.ttf?url', () => ({
  default: '/noto-sans-arabic.ttf',
}));

// `import axios from 'axios'` resolves through the module's `default` export.
// Two consumers in the bundle:
//   - the product's bootstrapBundledFonts calls `axios.get(...)` for the Inter TTFs.
//   - @repo/renderer/fontLoader calls `axios.create({ timeout })` for its OWN
//     per-instance client, then `.get(...)` on that.
// Both flow through `axiosGetMock` here — `create` returns the same shape the
// consumer sees.
vi.mock('axios', () => {
  const instance = { get: axiosGetMock };
  return { default: { ...instance, create: () => instance } };
});

// Dynamic import — `bootstrapBundledFonts` memoises its in-flight promise on
// module scope, so `vi.resetModules()` between tests is what makes each spec's
// "first call" actually first.
async function loadFresh() {
  vi.resetModules();
  return (await import('@/features/editor/core/fonts/bootstrapBundledFonts'))
    .bootstrapBundledFonts;
}

beforeEach(() => {
  registerFontMock.mockReset().mockResolvedValue(undefined);
  scanDocFontsMock.mockReset().mockReturnValue([]);
  loadCachedFontsMock.mockReset().mockResolvedValue([]);
  touchFontMock.mockReset().mockResolvedValue(undefined);
  createFontLoaderMock.mockReset().mockImplementation(() => ({
    ensureFontLoaded: vi.fn().mockResolvedValue(undefined),
    destroy: vi.fn(),
  }));
  setCurrentDocFontCountMock.mockReset();
  attachFontLoadObserverMock.mockReset().mockImplementation(() => vi.fn());
  axiosGetMock.mockReset().mockResolvedValue({ data: new ArrayBuffer(8) });
});

describe('bootstrapBundledFonts registers bundled faces on the harfbuzz byte bus', () => {
  it('registers Inter plus exactly one regular-upright text fallback', async () => {
    const bootstrapBundledFonts = await loadFresh();
    await bootstrapBundledFonts();

    // Both Inter variable TTFs and the single fallback face are fetched.
    expect(axiosGetMock).toHaveBeenCalledWith('/inter.ttf', {
      responseType: 'arraybuffer',
    });
    expect(axiosGetMock).toHaveBeenCalledWith('/inter-italic.ttf', {
      responseType: 'arraybuffer',
    });
    expect(axiosGetMock).toHaveBeenCalledWith('/noto-sans-arabic.ttf', {
      responseType: 'arraybuffer',
    });

    expect(registerFontMock).toHaveBeenCalledTimes(5);
    const slots = registerFontMock.mock.calls.map(([family, , opts]) => ({
      family,
      weight: (opts as { weight: number }).weight,
      italic: (opts as { italic: boolean }).italic,
      bundled: (opts as { bundled?: boolean }).bundled,
      fallback: (opts as { isFallback?: boolean }).isFallback === true,
    }));
    expect(slots).toEqual(
      expect.arrayContaining([
        {
          family: 'Inter',
          weight: 400,
          italic: false,
          bundled: true,
          fallback: false,
        },
        {
          family: 'Inter',
          weight: 700,
          italic: false,
          bundled: true,
          fallback: false,
        },
        {
          family: 'Inter',
          weight: 400,
          italic: true,
          bundled: true,
          fallback: false,
        },
        {
          family: 'Inter',
          weight: 700,
          italic: true,
          bundled: true,
          fallback: false,
        },
        {
          family: 'Noto Sans Arabic',
          weight: 400,
          italic: false,
          bundled: true,
          fallback: true,
        },
      ]),
    );
    expect(slots.filter((slot) => slot.fallback)).toHaveLength(1);
  });

  it('rejects when Inter registration fails — bundled font registration is required', async () => {
    registerFontMock.mockRejectedValueOnce(new Error('register failed'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bootstrapBundledFonts = await loadFresh();

    await expect(bootstrapBundledFonts()).rejects.toThrow(/register failed/);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('is idempotent while pending — concurrent callers share one in-flight promise', async () => {
    const bootstrapBundledFonts = await loadFresh();
    const [a, b] = [bootstrapBundledFonts(), bootstrapBundledFonts()];
    await Promise.all([a, b]);
    // The three bundled TTFs are fetched exactly once regardless of caller count.
    expect(axiosGetMock).toHaveBeenCalledTimes(3);
  });
});

function embeddedSubsets() {
  return [
    {
      id: 'saved-latin',
      family: 'Saved Font',
      weight: 400,
      italic: false,
      bytes: new Uint8Array([1]),
      subsetTag: 'latin',
      unicodeRanges: [[0, 127]] as const,
      axes: { wght: 450, wdth: 95 },
      bundled: true,
      isFallback: false,
    },
    {
      id: 'saved-arabic',
      family: 'Saved Font',
      weight: 400,
      italic: false,
      bytes: new Uint8Array([2]),
      subsetTag: 'arabic',
      unicodeRanges: [[0x600, 0x6ff]] as const,
      axes: { wght: 450, wdth: 95 },
      bundled: false,
      isFallback: true,
    },
  ];
}
function expectEmbeddedSubsets(weight: number) {
  expect(registerFontMock).toHaveBeenCalledTimes(2);
  embeddedSubsets().forEach((font, index) => {
    expect(registerFontMock).toHaveBeenNthCalledWith(
      index + 1,
      font.family,
      expect.any(ArrayBuffer),
      {
        weight,
        italic: false,
        axes:
          weight === font.weight ? font.axes : { ...font.axes, wght: weight },
        subsetTag: font.subsetTag,
        unicodeRange: font.unicodeRanges
          .map(([from, to]) => `U+${from.toString(16)}-${to.toString(16)}`)
          .join(', '),
        bundled: font.bundled,
        isFallback: font.isFallback,
      },
    );
    expect(new Uint8Array(registerFontMock.mock.calls[index]![1])).toEqual(
      font.bytes,
    );
  });
}

describe('loadDocumentFonts hybrid lazy load', () => {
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

  it('requests only document tuples not supplied by embedded fonts', async () => {
    vi.resetModules();
    const { loadDocumentFonts } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const missing = { family: 'Roboto', weight: 700, italic: true };
    const page = makePageWithScannedFonts([
      { family: 'Saved Font', weight: 400, italic: false },
      missing,
    ]);
    const fallback = {
      id: 'saved-fallback',
      family: 'Saved fallback',
      weight: 400,
      italic: false,
      bytes: new Uint8Array([3]),
      isFallback: true,
    };

    await loadDocumentFonts(page, undefined, undefined, [
      ...embeddedSubsets(),
      fallback,
    ]);

    expect(loadCachedFontsMock).toHaveBeenCalledExactlyOnceWith([missing]);
    expect(registerFontMock).toHaveBeenCalledTimes(3);
    expect(
      createFontLoaderMock.mock.results[0]!.value.ensureFontLoaded,
    ).toHaveBeenCalledExactlyOnceWith('Roboto', 700, true);
  });

  it('does not read the cache when embedded fonts satisfy every document tuple', async () => {
    vi.resetModules();
    const { loadDocumentFonts } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const page = makePageWithScannedFonts([
      { family: 'Saved Font', weight: 400, italic: false },
    ]);
    await loadDocumentFonts(page, undefined, undefined, embeddedSubsets());
    expect(loadCachedFontsMock).not.toHaveBeenCalled();
    expectEmbeddedSubsets(400);
  });

  it('reports embedded registration failure without falling back to a different cached face', async () => {
    vi.resetModules();
    const { loadDocumentFonts } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const font = { family: 'Saved Font', weight: 400, italic: false };
    const page = makePageWithScannedFonts([font]);
    registerFontMock.mockRejectedValueOnce(new Error('corrupt saved binary'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(
        (await loadDocumentFonts(page, undefined, undefined, embeddedSubsets()))
          .failed,
      ).toEqual([font]);
      expect(loadCachedFontsMock).not.toHaveBeenCalled();
      expect(
        createFontLoaderMock.mock.results[0]!.value.ensureFontLoaded,
      ).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('restores every embedded subset and its metadata before the initial page renders', async () => {
    vi.resetModules();
    const { loadDocumentFonts } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const page = makePageWithScannedFonts([
      { family: 'Saved Font', weight: 400, italic: false },
    ]);
    expect(
      (await loadDocumentFonts(page, undefined, undefined, embeddedSubsets()))
        .failed,
    ).toEqual([]);
    expectEmbeddedSubsets(400);
    expect(
      createFontLoaderMock.mock.results[0]!.value.ensureFontLoaded,
    ).not.toHaveBeenCalled();
  });

  it('restores a saved fallback face before rendering even when no node names that family', async () => {
    vi.resetModules();
    const { loadDocumentFonts } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const fallback = {
      id: 'saved-fallback',
      family: 'Saved fallback',
      weight: 400,
      italic: false,
      bytes: new Uint8Array([3]),
      subsetTag: 'symbols',
      unicodeRanges: [[0x2600, 0x26ff]] as const,
      isFallback: true,
    };
    const page = makePageWithScannedFonts([
      { family: 'Saved Font', weight: 400, italic: false },
    ]);
    expect(
      (
        await loadDocumentFonts(page, undefined, undefined, [
          ...embeddedSubsets(),
          fallback,
        ])
      ).failed,
    ).toEqual([]);
    expect(registerFontMock).toHaveBeenCalledWith(
      fallback.family,
      expect.any(ArrayBuffer),
      {
        weight: 400,
        italic: false,
        axes: { wght: 400 },
        subsetTag: 'symbols',
        unicodeRange: 'U+2600-26ff',
        isFallback: true,
      },
    );
    expect(setCurrentDocFontCountMock).toHaveBeenCalledWith(2);
    expect(
      createFontLoaderMock.mock.results[0]!.value.ensureFontLoaded,
    ).not.toHaveBeenCalled();
  });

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

    const { loadDocumentFonts } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const page = makePageWithScannedFonts([
      { family: 'Roboto', weight: 400, italic: false },
    ]);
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
    expect(touchFontMock).toHaveBeenCalledWith(
      'Roboto',
      400,
      false,
      'google',
      undefined,
    );
  });

  it('doc-used font NOT in cache → falls through to loader fetch path', async () => {
    vi.resetModules();
    loadCachedFontsMock.mockResolvedValueOnce([]); // empty cache
    const ensureFontLoadedMock = vi.fn().mockResolvedValue(undefined);
    createFontLoaderMock.mockReturnValueOnce({
      ensureFontLoaded: ensureFontLoadedMock,
      destroy: vi.fn(),
    });

    const { loadDocumentFonts } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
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

  it('fetches an uncached face without waiting for a cached face to register', async () => {
    vi.resetModules();
    loadCachedFontsMock.mockResolvedValueOnce([
      {
        family: 'Roboto',
        weight: 400,
        italic: false,
        ttf: new ArrayBuffer(2),
        lastUsed: 1,
        source: 'google',
      },
    ]);
    let registered!: () => void;
    registerFontMock.mockReturnValueOnce(
      new Promise<void>((resolve) => (registered = resolve)),
    );
    const ensureFontLoadedMock = vi.fn().mockResolvedValue(undefined);
    createFontLoaderMock.mockReturnValueOnce({
      ensureFontLoaded: ensureFontLoadedMock,
      destroy: vi.fn(),
    });
    const { startDocumentFontLoad } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const page = makePageWithScannedFonts([
      { family: 'Roboto', weight: 400, italic: false },
      { family: 'Montserrat', weight: 700, italic: false },
    ]);
    const load = startDocumentFontLoad(page);
    let local = false;
    load.local.then(() => (local = true));

    await vi.waitFor(() =>
      expect(ensureFontLoadedMock).toHaveBeenCalledWith(
        'Montserrat',
        700,
        false,
      ),
    );
    expect(local).toBe(false);
    registered();
    await load.local;
    expect((await load.done).failed).toEqual([]);
    expect(ensureFontLoadedMock).toHaveBeenCalledTimes(1);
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

    const { loadDocumentFonts } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const page = makePageWithScannedFonts([
      { family: 'Roboto', weight: 400, italic: false },
    ]);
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
    // lookup matches the persisted entry.
    expect(touchFontMock).toHaveBeenCalledWith(
      'Roboto',
      400,
      false,
      'google',
      'latin',
    );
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

    const { loadDocumentFonts } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const page = makePageWithScannedFonts([
      { family: 'Roboto', weight: 400, italic: false },
    ]);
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
    const { loadDocumentFonts } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const page = makePageWithScannedFonts([
      { family: 'Inter', weight: 500, italic: false },
    ]);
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
    const { loadDocumentFonts } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const page = makePageWithScannedFonts([
      { family: 'Roboto', weight: 400, italic: false },
    ]);
    await loadDocumentFonts(page);
    expect(registerFontMock.mock.calls[0]?.[1]).toBe(latinBuffer);
  });

  it.each([
    { subsetTags: ['latin', 'latin'], winner: 'upload' },
    { subsetTags: [undefined, undefined], winner: 'google' },
    { subsetTags: ['latin', undefined], winner: 'google' },
    { subsetTags: [undefined, 'latin'], winner: 'upload' },
  ])(
    'preserves source preference for $subsetTags ($winner wins)',
    async ({ subsetTags, winner }) => {
      vi.resetModules();
      const { loadDocumentFonts } =
        await import('@/features/editor/core/fonts/bootstrapWebFonts');
      const tuple = { family: 'Roboto', weight: 400, italic: false };
      const google = new Uint8Array([1]).buffer;
      const upload = new Uint8Array([2]).buffer;
      loadCachedFontsMock.mockResolvedValueOnce([
        {
          ...tuple,
          source: 'google',
          subsetTag: subsetTags[0],
          ttf: google,
          lastUsed: 1,
        },
        {
          ...tuple,
          source: 'upload',
          subsetTag: subsetTags[1],
          ttf: upload,
          lastUsed: 1,
        },
      ]);

      await loadDocumentFonts(makePageWithScannedFonts([tuple]));

      expect(registerFontMock).toHaveBeenCalledTimes(1);
      expect(registerFontMock.mock.calls[0]?.[1]).toBe(
        winner === 'google' ? google : upload,
      );
      expect(touchFontMock).toHaveBeenCalledWith(
        'Roboto',
        400,
        false,
        winner,
        subsetTags[winner === 'google' ? 0 : 1],
      );
    },
  );
});

describe('loadDocumentFonts StrictMode loser-bootstrap gate (font-count)', () => {
  function makePage(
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
  function fakeScene(label: string) {
    return {
      getAllNodes: () => new Map(),
      subscribeAll: () => () => {},
      __label: label,
    } as unknown as Parameters<
      typeof import('@/features/editor/core/fonts/bootstrapWebFonts').createDocObserverHandle
    >[0];
  }

  it('loser resolving AFTER winner does NOT write the font-count (winner owns the slot)', async () => {
    // The reverse-order race for the shared harfbuzz font-count write. The
    // loser's fire-and-forget `loadDocumentFonts` resolves after the winner
    // already claimed ownership. The loser's handle reads `isCurrent() ===
    // false` and bails BEFORE touching the slot.
    vi.resetModules();
    const { createDocObserverHandle, loadDocumentFonts } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');

    const loser = createDocObserverHandle(fakeScene('loser'));
    createDocObserverHandle(fakeScene('winner'));
    expect(loser.isCurrent()).toBe(false);

    setCurrentDocFontCountMock.mockClear();

    await loadDocumentFonts(
      makePage([{ family: 'A', weight: 400, italic: false }]),
      undefined,
      loser,
    );

    expect(setCurrentDocFontCountMock).not.toHaveBeenCalled();
  });

  it('current owner writes the font-count', async () => {
    vi.resetModules();
    const { createDocObserverHandle, loadDocumentFonts } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');

    const winner = createDocObserverHandle(fakeScene('winner'));
    expect(winner.isCurrent()).toBe(true);

    setCurrentDocFontCountMock.mockClear();

    await loadDocumentFonts(
      makePage([{ family: 'A', weight: 400, italic: false }]),
      undefined,
      winner,
    );

    // harfbuzz LRU sizing is needed on render-core too — ungated.
    expect(setCurrentDocFontCountMock).toHaveBeenCalledWith(1);
  });

  it("uses the caller's page scan instead of scanning the page again", async () => {
    vi.resetModules();
    const { loadDocumentFonts } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const page = makePage([]);
    scanDocFontsMock.mockClear();
    setCurrentDocFontCountMock.mockClear();

    const result = await loadDocumentFonts(
      page,
      undefined,
      undefined,
      [],
      [
        { family: 'A', weight: 400, italic: false },
        { family: 'B', weight: 700, italic: true },
      ],
    );

    expect(scanDocFontsMock).not.toHaveBeenCalled();
    expect(setCurrentDocFontCountMock).toHaveBeenCalledWith(2);
    expect(result.scanned).toHaveLength(2);
  });

  it('no handle (standalone caller) writes the font-count', async () => {
    vi.resetModules();
    const { loadDocumentFonts } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');

    setCurrentDocFontCountMock.mockClear();

    await loadDocumentFonts(
      makePage([{ family: 'A', weight: 400, italic: false }]),
    );

    expect(setCurrentDocFontCountMock).toHaveBeenCalledWith(1);
  });
});

describe('createDocObserverHandle — font-load observer wiring', () => {
  function fakeScene(label: string) {
    return {
      getAllNodes: () => new Map(),
      subscribeAll: () => () => {},
      __label: label,
    } as unknown as Parameters<
      typeof import('@/features/editor/core/fonts/bootstrapWebFonts').createDocObserverHandle
    >[0];
  }

  it('wires the font-load observer against the initial scene', async () => {
    vi.resetModules();
    const { createDocObserverHandle } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const scene = fakeScene('s1');
    createDocObserverHandle(scene);

    expect(attachFontLoadObserverMock).toHaveBeenCalledTimes(1);
    expect(attachFontLoadObserverMock.mock.calls[0]?.[0]?.scene).toBe(scene);
  });

  it('loads an edited weight from the embedded document font through the live observer', async () => {
    vi.resetModules();
    const { createDocObserverHandle } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const body = new Uint8Array([1, 2, 3, 4]);
    createDocObserverHandle(fakeScene('imported'), undefined, () => [
      {
        id: 'source-face',
        family: 'Source Font',
        weight: 400,
        italic: false,
        bytes: body,
      },
    ]);
    const loader = attachFontLoadObserverMock.mock.calls[0]![0].loader!;
    await loader.ensureFontLoaded('Source Font', 700, false);
    expect(registerFontMock).toHaveBeenCalledWith(
      'Source Font',
      expect.any(ArrayBuffer),
      { weight: 700, italic: false, axes: { wght: 700 } },
    );
    expect(new Uint8Array(registerFontMock.mock.calls[0]![1])).toEqual(body);
    expect(
      createFontLoaderMock.mock.results[0]!.value.ensureFontLoaded,
    ).not.toHaveBeenCalled();
  });

  it('restores every embedded subset and metadata for a new weight through the existing live observer', async () => {
    vi.resetModules();
    const { createDocObserverHandle } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const handle = createDocObserverHandle(
      fakeScene('subsets'),
      undefined,
      embeddedSubsets,
    );
    try {
      await attachFontLoadObserverMock.mock.calls[0]![0].loader!.ensureFontLoaded(
        'Saved Font',
        700,
        false,
      );
      expectEmbeddedSubsets(700);
      expect(
        createFontLoaderMock.mock.results[0]!.value.ensureFontLoaded,
      ).not.toHaveBeenCalled();
    } finally {
      handle.dispose();
    }
  });

  it('rewireForScene detaches the prior font-load observer and attaches a fresh one (page switch)', async () => {
    vi.resetModules();
    const fontUnsub1 = vi.fn();
    const fontUnsub2 = vi.fn();
    attachFontLoadObserverMock
      .mockImplementationOnce(() => fontUnsub1)
      .mockImplementationOnce(() => fontUnsub2);

    const { createDocObserverHandle } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const scene1 = fakeScene('s1');
    const scene2 = fakeScene('s2');

    const handle = createDocObserverHandle(scene1);
    expect(fontUnsub1).not.toHaveBeenCalled();

    handle.rewireForScene(scene2);
    expect(fontUnsub1).toHaveBeenCalledTimes(1);
    expect(fontUnsub2).not.toHaveBeenCalled();

    expect(attachFontLoadObserverMock).toHaveBeenCalledTimes(2);
    expect(attachFontLoadObserverMock.mock.calls[1]?.[0]?.scene).toBe(scene2);
  });

  it('rewireForScene onto the scene it already observes keeps that observer (no second page scan)', async () => {
    // Publishing the first page re-points the handle at the scene it was
    // created for. Re-attaching there re-read every text node of the page —
    // a third full scan of modern-100k on every open.
    vi.resetModules();
    const fontUnsub = vi.fn();
    attachFontLoadObserverMock.mockImplementationOnce(() => fontUnsub);
    const { createDocObserverHandle } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const scene = fakeScene('s1');
    const handle = createDocObserverHandle(scene);
    const rival = createDocObserverHandle(fakeScene('rival'));
    expect(handle.isCurrent()).toBe(false);

    handle.rewireForScene(scene);

    // Same observer, still live, and the handle re-claimed the shared slot.
    expect(fontUnsub).not.toHaveBeenCalled();
    expect(
      attachFontLoadObserverMock.mock.calls.filter(
        ([opts]) => opts.scene === scene,
      ),
    ).toHaveLength(1);
    expect(handle.isCurrent()).toBe(true);
    rival.dispose();
    handle.dispose();
    expect(fontUnsub).toHaveBeenCalledTimes(1);
  });

  it("hands the caller's page scan to the initial observer only", async () => {
    vi.resetModules();
    const { createDocObserverHandle } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const usages = [
      { family: 'A', weight: 400, italic: false, codepoints: [65] },
    ];
    const handle = createDocObserverHandle(
      fakeScene('s1'),
      undefined,
      undefined,
      usages,
    );
    handle.rewireForScene(fakeScene('s2'));

    expect(attachFontLoadObserverMock.mock.calls[0]?.[0]).toMatchObject({
      initialUsages: usages,
    });
    // A later page was never scanned by the caller; its observer scans it.
    expect(
      attachFontLoadObserverMock.mock.calls[1]?.[0]?.initialUsages,
    ).toBeUndefined();
  });

  it('dispose unsubscribes the font-load observer and resets the shared font-count (owner)', async () => {
    vi.resetModules();
    const fontUnsub = vi.fn();
    attachFontLoadObserverMock.mockImplementationOnce(() => fontUnsub);

    const { createDocObserverHandle } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const handle = createDocObserverHandle(fakeScene('s1'));
    setCurrentDocFontCountMock.mockClear();
    handle.dispose();

    expect(fontUnsub).toHaveBeenCalledTimes(1);
    // Sole owner → dispose resets the shared LRU sizing slot.
    expect(setCurrentDocFontCountMock).toHaveBeenCalledWith(0);
  });

  it('dispose is idempotent across repeated calls', async () => {
    vi.resetModules();
    const fontUnsub = vi.fn();
    attachFontLoadObserverMock.mockImplementationOnce(() => fontUnsub);

    const { createDocObserverHandle } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const handle = createDocObserverHandle(fakeScene('s1'));
    handle.dispose();
    handle.dispose();
    expect(fontUnsub).toHaveBeenCalledTimes(1);
  });

  it('subscribe / unsubscribe counts balance across a session (open → switch → switch → close)', async () => {
    vi.resetModules();
    const fontUnsubs: ReturnType<typeof vi.fn>[] = [];
    attachFontLoadObserverMock.mockImplementation(() => {
      const u = vi.fn();
      fontUnsubs.push(u);
      return u;
    });

    const { createDocObserverHandle } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const handle = createDocObserverHandle(fakeScene('s1'));
    handle.rewireForScene(fakeScene('s2'));
    handle.rewireForScene(fakeScene('s3'));
    handle.dispose();

    expect(fontUnsubs.length).toBe(3);
    for (const u of fontUnsubs) {
      expect(u).toHaveBeenCalledTimes(1);
    }
  });

  it('StrictMode race — loser handle disposing AFTER winner attaches leaves the winner intact', async () => {
    // Two bootstraps run concurrently. The loser's dispose must NOT detach the
    // winner's observer, nor reset the shared font-count (the winner owns it).
    vi.resetModules();
    const loserFontUnsub = vi.fn();
    const winnerFontUnsub = vi.fn();
    attachFontLoadObserverMock
      .mockImplementationOnce(() => loserFontUnsub)
      .mockImplementationOnce(() => winnerFontUnsub);

    const { createDocObserverHandle } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const loser = createDocObserverHandle(fakeScene('loser'));
    const winner = createDocObserverHandle(fakeScene('winner'));
    expect(winner.isCurrent()).toBe(true);
    expect(loser.isCurrent()).toBe(false);

    setCurrentDocFontCountMock.mockClear();
    loser.dispose();

    // Winner's observer MUST NOT be detached.
    expect(winnerFontUnsub).not.toHaveBeenCalled();
    // Loser's own observer IS detached.
    expect(loserFontUnsub).toHaveBeenCalledTimes(1);
    // The shared font-count slot must NOT be reset — winner is still owner.
    expect(setCurrentDocFontCountMock).not.toHaveBeenCalled();

    // Winner's dispose still works and resets the slot (it was the owner).
    winner.dispose();
    expect(winnerFontUnsub).toHaveBeenCalledTimes(1);
    expect(setCurrentDocFontCountMock).toHaveBeenCalledWith(0);
  });
});

it('registers document-owned exact fonts before same-tuple cache entries or catalogue fetches', async () => {
  vi.resetModules();
  const family = 'Source Sans [web 12345678]';
  const bytes = new Uint8Array([1, 2, 3, 4]);
  scanDocFontsMock.mockReturnValue([{ family, weight: 500, italic: false }]);
  loadCachedFontsMock.mockResolvedValueOnce([
    {
      family,
      weight: 500,
      italic: false,
      ttf: new Uint8Array([9, 9]).buffer,
      lastUsed: 1,
      source: 'google',
    },
  ]);
  const { WorkspaceTesting } = await import('@repo/workspace/testing');
  const doc = await WorkspaceTesting.open({
    workspaceId: 'source-font-bootstrap',
  });
  const { loadDocumentFonts, getSharedFontLoader } =
    await import('@/features/editor/core/fonts/bootstrapWebFonts');
  const loader = getSharedFontLoader();
  try {
    const result = await loadDocumentFonts(
      doc.getPages()[0]!,
      loader,
      undefined,
      [{ id: 'font-source', family, weight: 500, italic: false, bytes }],
    );
    expect(result.failed).toEqual([]);
    const registered = registerFontMock.mock.calls.find(
      (call) => call[0] === family,
    )?.[1];
    if (!(registered instanceof ArrayBuffer))
      throw new Error('Exact font body was not registered');
    expect(new Uint8Array(registered)).toEqual(bytes);
    expect(registerFontMock).toHaveBeenCalledWith(family, bytes.buffer, {
      weight: 500,
      italic: false,
      axes: { wght: 500 },
    });
    expect(loader.ensureFontLoaded).not.toHaveBeenCalled();
    expect(touchFontMock).not.toHaveBeenCalled();
  } finally {
    doc.destroy();
  }
});
