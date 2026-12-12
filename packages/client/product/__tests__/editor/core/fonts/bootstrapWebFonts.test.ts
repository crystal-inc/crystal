import { describe, it, expect, vi, beforeEach } from 'vitest';
import { syntheticFontFace } from '@repo/workspace/testing';

// Hoisted mocks: `vi.mock` calls are lifted to the top of the file, so any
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
      _required?: readonly {
        family: string;
        weight: number;
        italic: boolean;
      }[],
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
// a real font fetch or live browser font registration. `loadHarfBuzz` is left real
// (harfbuzzjs runs in node) so `bootstrapBundledFonts` resolves its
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
// doesn't depend on vitest's asset resolution: axios (mocked below) never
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
// Both flow through `axiosGetMock` here: `create` returns the same shape the
// consumer sees.
vi.mock('axios', () => {
  const instance = { get: axiosGetMock };
  return { default: { ...instance, create: () => instance } };
});

// Dynamic import: `bootstrapBundledFonts` memoises its in-flight promise on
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
  it('shares one Inter and regular fallback registration across pending callers', async () => {
    const bootstrapBundledFonts = await loadFresh();
    const first = bootstrapBundledFonts();
    const second = bootstrapBundledFonts();
    await Promise.all([first, second]);

    expect(axiosGetMock).toHaveBeenCalledTimes(3);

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

  it('rejects when Inter registration fails: bundled font registration is required', async () => {
    registerFontMock.mockRejectedValueOnce(new Error('register failed'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bootstrapBundledFonts = await loadFresh();

    await expect(bootstrapBundledFonts()).rejects.toThrow(/register failed/);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});

/** A face with a `wght` axis: only such a face is reused at another weight. */
function variableFace(marker: number) {
  return syntheticFontFace({
    weightClass: 400,
    wght: { min: 100, default: 400, max: 900 },
    marker,
  });
}
function embeddedSubsets() {
  return [
    {
      id: 'saved-latin',
      family: 'Saved Font',
      weight: 400,
      italic: false,
      bytes: variableFace(1),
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
      bytes: variableFace(2),
      subsetTag: 'arabic',
      unicodeRanges: [[0x600, 0x6ff]] as const,
      axes: { wght: 450, wdth: 95 },
      bundled: false,
      isFallback: true,
    },
  ];
}
function expectEmbeddedSubsets(weight: number, totalRegistrations = 2) {
  expect(registerFontMock).toHaveBeenCalledTimes(totalRegistrations);
  const calls = registerFontMock.mock.calls.filter(
    ([family]) => family === 'Saved Font',
  );
  expect(calls).toHaveLength(2);
  embeddedSubsets().forEach((font, index) => {
    expect(calls[index]).toEqual([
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
    ]);
    expect(new Uint8Array(calls[index]![1])).toEqual(font.bytes);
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

  it('restores all embedded subsets and the unnamed fallback without cache or network', async () => {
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
    expect(loadCachedFontsMock).not.toHaveBeenCalled();
    expectEmbeddedSubsets(400, 3);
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
    const fallbackCall = registerFontMock.mock.calls.find(
      ([family]) => family === fallback.family,
    );
    expect(new Uint8Array(fallbackCall![1])).toEqual(fallback.bytes);
    expect(setCurrentDocFontCountMock).toHaveBeenCalledExactlyOnceWith(2);
    expect(
      createFontLoaderMock.mock.results[0]!.value.ensureFontLoaded,
    ).not.toHaveBeenCalled();
  });

  it('registers each warm tuple once with canonical bytes, axes and the exact cache touch', async () => {
    vi.resetModules();
    const { loadDocumentFonts } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const single = { family: 'Single Binary', weight: 400, italic: false };
    const subset = { family: 'Roboto', weight: 400, italic: false };
    const variable = { family: 'Inter', weight: 500, italic: false };
    const singleBuffer = new Uint8Array([0xab, 0xcd]).buffer;
    const latinBuffer = new Uint8Array([0x01, 0x02]).buffer;
    const cyrillicBuffer = new Uint8Array([0x03, 0x04]).buffer;
    const legacyBuffer = new Uint8Array([0xa2]).buffer;
    const axesBuffer = new Uint8Array([0x10, 0x20]).buffer;
    const axes = { wght: 525, wdth: 92 };
    const common = { lastUsed: 12_345, source: 'google' };
    loadCachedFontsMock.mockResolvedValueOnce([
      { ...single, ...common, ttf: singleBuffer },
      { ...subset, ...common, ttf: legacyBuffer },
      { ...subset, ...common, ttf: latinBuffer, subsetTag: 'latin' },
      { ...subset, ...common, ttf: cyrillicBuffer, subsetTag: 'cyrillic' },
      { ...variable, ...common, ttf: axesBuffer, axes },
    ]);

    const result = await loadDocumentFonts(
      makePageWithScannedFonts([single, subset, variable]),
    );

    expect(result.failed).toEqual([]);
    expect(registerFontMock).toHaveBeenCalledTimes(3);
    for (const [tuple, bytes, expectedAxes, subsetTag] of [
      [single, singleBuffer, { wght: 400 }, undefined],
      [subset, latinBuffer, { wght: 400 }, 'latin'],
      [variable, axesBuffer, axes, undefined],
    ] as const) {
      expect(registerFontMock).toHaveBeenCalledWith(tuple.family, bytes, {
        weight: tuple.weight,
        italic: tuple.italic,
        axes: expectedAxes,
      });
      const registration = registerFontMock.mock.calls.find(
        ([family]) => family === tuple.family,
      );
      expect(registration?.[1]).toBe(bytes);
      expect(touchFontMock).toHaveBeenCalledWith(
        tuple.family,
        tuple.weight,
        tuple.italic,
        'google',
        subsetTag,
      );
    }
    expect(touchFontMock).toHaveBeenCalledTimes(3);
    expect(
      createFontLoaderMock.mock.results[0]!.value.ensureFontLoaded,
    ).not.toHaveBeenCalled();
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
    expect(setCurrentDocFontCountMock).toHaveBeenCalledExactlyOnceWith(1);

    // Loader was asked to fetch.
    expect(ensureFontLoadedMock).toHaveBeenCalledWith('Montserrat', 700, false);
    // No eager registerFont because cache had nothing for this tuple.
    expect(registerFontMock).not.toHaveBeenCalled();
    expect(touchFontMock).not.toHaveBeenCalled();
  });

  it('fetches uncached and non-canonical-only tuples while another font registers', async () => {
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
      {
        family: 'Roboto Condensed',
        weight: 400,
        italic: false,
        ttf: new Uint8Array([3, 4]).buffer,
        lastUsed: 1,
        source: 'google',
        subsetTag: 'cyrillic',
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
      { family: 'Roboto Condensed', weight: 400, italic: false },
    ]);
    const load = startDocumentFontLoad(page);
    let local = false;
    load.local.then(() => (local = true));

    await vi.waitFor(() => {
      expect(ensureFontLoadedMock).toHaveBeenCalledWith(
        'Montserrat',
        700,
        false,
      );
      expect(ensureFontLoadedMock).toHaveBeenCalledWith(
        'Roboto Condensed',
        400,
        false,
      );
    });
    expect(local).toBe(false);
    registered();
    await load.local;
    expect((await load.done).failed).toEqual([]);
    expect(ensureFontLoadedMock).toHaveBeenCalledTimes(2);
    expect(registerFontMock).toHaveBeenCalledTimes(1);
    expect(registerFontMock.mock.calls[0]?.[0]).toBe('Roboto');
  });

  it('preserves cache-source preference for each canonical and single-binary combination', async () => {
    vi.resetModules();
    const { loadDocumentFonts } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const cases = [
      { subsetTags: ['latin', 'latin'], winner: 'upload' },
      { subsetTags: [undefined, undefined], winner: 'google' },
      { subsetTags: ['latin', undefined], winner: 'google' },
      { subsetTags: [undefined, 'latin'], winner: 'upload' },
    ] as const;
    const scenarios = cases.map(({ subsetTags, winner }, index) => {
      const tuple = {
        family: 'Roboto',
        weight: 400 + index * 100,
        italic: false,
      };
      const google = {
        ...tuple,
        source: 'google',
        subsetTag: subsetTags[0],
        ttf: new Uint8Array([index, 1]).buffer,
        lastUsed: 1,
      };
      const upload = {
        ...tuple,
        source: 'upload',
        subsetTag: subsetTags[1],
        ttf: new Uint8Array([index, 2]).buffer,
        lastUsed: 1,
      };
      return {
        tuple,
        cached: [google, upload],
        expected: winner === 'google' ? google : upload,
      };
    });
    loadCachedFontsMock.mockResolvedValueOnce(
      scenarios.flatMap(({ cached }) => cached),
    );

    await loadDocumentFonts(
      makePageWithScannedFonts(scenarios.map(({ tuple }) => tuple)),
    );

    expect(registerFontMock).toHaveBeenCalledTimes(scenarios.length);
    for (const { tuple, expected } of scenarios) {
      const registration = registerFontMock.mock.calls.find(
        ([, , options]) =>
          (options as { weight: number }).weight === tuple.weight,
      );
      expect(registration?.[1]).toBe(expected.ttf);
      expect(touchFontMock).toHaveBeenCalledWith(
        tuple.family,
        tuple.weight,
        false,
        expected.source,
        expected.subsetTag,
      );
    }
  });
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

  it('only the current bootstrap publishes the shared font count', async () => {
    // The reverse-order race for the shared harfbuzz font-count write. The
    // loser's fire-and-forget `loadDocumentFonts` resolves after the winner
    // already claimed ownership. The loser's handle reads `isCurrent() ===
    // false` and bails BEFORE touching the slot.
    vi.resetModules();
    const { createDocObserverHandle, loadDocumentFonts } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');

    const loser = createDocObserverHandle(fakeScene('loser'));
    const winner = createDocObserverHandle(fakeScene('winner'));
    expect(winner.isCurrent()).toBe(true);
    expect(loser.isCurrent()).toBe(false);

    setCurrentDocFontCountMock.mockClear();

    await loadDocumentFonts(
      makePage([{ family: 'A', weight: 400, italic: false }]),
      undefined,
      loser,
    );

    expect(setCurrentDocFontCountMock).not.toHaveBeenCalled();

    await loadDocumentFonts(
      makePage([{ family: 'A', weight: 400, italic: false }]),
      undefined,
      winner,
    );
    expect(setCurrentDocFontCountMock).toHaveBeenCalledExactlyOnceWith(1);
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
});

describe('createDocObserverHandle: font-load observer wiring', () => {
  function fakeScene(label: string) {
    return {
      getAllNodes: () => new Map(),
      subscribeAll: () => () => {},
      __label: label,
    } as unknown as Parameters<
      typeof import('@/features/editor/core/fonts/bootstrapWebFonts').createDocObserverHandle
    >[0];
  }

  it('loads an edited weight from the embedded document font through the live observer', async () => {
    vi.resetModules();
    const { createDocObserverHandle } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const body = variableFace(4);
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

  it('fetches a weight a static embedded face does not draw instead of reusing it', async () => {
    vi.resetModules();
    const { createDocObserverHandle } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    // Static Bold, stamped with `axes.wght` as earlier builds stored it.
    createDocObserverHandle(fakeScene('static'), undefined, () => [
      {
        id: 'static-bold',
        family: 'Inter',
        weight: 700,
        italic: false,
        bytes: syntheticFontFace({ weightClass: 700 }),
        axes: { wght: 700 },
      },
    ]);
    const loader = attachFontLoadObserverMock.mock.calls[0]![0].loader!;
    await loader.ensureFontLoaded('Inter', 300, false);
    expect(registerFontMock).not.toHaveBeenCalled();
    expect(
      createFontLoaderMock.mock.results[0]!.value.ensureFontLoaded,
    ).toHaveBeenCalledExactlyOnceWith('Inter', 300, false);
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

  it('rewireForScene onto the scene it already observes keeps that observer (no second page scan)', async () => {
    // Publishing the first page re-points the handle at the scene it was
    // created for. Re-attaching there re-read every text node of the page:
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

  it('hands off the initial scan, balances subscriptions through page switches, and disposes once', async () => {
    vi.resetModules();
    const fontUnsubs: ReturnType<typeof vi.fn>[] = [];
    attachFontLoadObserverMock.mockImplementation(() => {
      const unsubscribe = vi.fn();
      fontUnsubs.push(unsubscribe);
      return unsubscribe;
    });
    const { createDocObserverHandle } =
      await import('@/features/editor/core/fonts/bootstrapWebFonts');
    const first = fakeScene('first');
    const second = fakeScene('second');
    const third = fakeScene('third');
    const usages = [
      { family: 'A', weight: 400, italic: false, codepoints: [65] },
    ];
    const handle = createDocObserverHandle(first, undefined, undefined, usages);
    expect(attachFontLoadObserverMock).toHaveBeenCalledOnce();
    expect(attachFontLoadObserverMock.mock.calls[0]?.[0].scene).toBe(first);
    expect(attachFontLoadObserverMock.mock.calls[0]?.[0].initialUsages).toBe(
      usages,
    );
    expect(fontUnsubs[0]).not.toHaveBeenCalled();

    handle.rewireForScene(second);
    expect(attachFontLoadObserverMock).toHaveBeenCalledTimes(2);
    expect(attachFontLoadObserverMock.mock.calls[1]?.[0].scene).toBe(second);
    expect(
      attachFontLoadObserverMock.mock.calls[1]?.[0].initialUsages,
    ).toBeUndefined();
    expect(fontUnsubs[0]).toHaveBeenCalledOnce();
    expect(fontUnsubs[1]).not.toHaveBeenCalled();

    handle.rewireForScene(third);
    expect(attachFontLoadObserverMock).toHaveBeenCalledTimes(3);
    expect(attachFontLoadObserverMock.mock.calls[2]?.[0].scene).toBe(third);
    expect(
      attachFontLoadObserverMock.mock.calls[2]?.[0].initialUsages,
    ).toBeUndefined();
    expect(fontUnsubs[1]).toHaveBeenCalledOnce();
    expect(fontUnsubs[2]).not.toHaveBeenCalled();

    setCurrentDocFontCountMock.mockClear();
    handle.dispose();
    handle.dispose();
    for (const unsubscribe of fontUnsubs)
      expect(unsubscribe).toHaveBeenCalledOnce();
    expect(setCurrentDocFontCountMock).toHaveBeenCalledExactlyOnceWith(0);
  });

  it('StrictMode race: loser handle disposing AFTER winner attaches leaves the winner intact', async () => {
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
    // The shared font-count slot must NOT be reset: winner is still owner.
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
