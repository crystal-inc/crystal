import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';

type FakeFontFace = {
  family: string;
  source: ArrayBuffer;
  descriptors:
    { weight?: string; style?: string; unicodeRange?: string } | undefined;
  load: ReturnType<typeof vi.fn>;
};

let fontFaceCtor: ReturnType<typeof vi.fn>;
let documentFontsAdd: ReturnType<typeof vi.fn>;
let documentFontsDelete: ReturnType<typeof vi.fn>;

// Inter Variable TTF: canonical copy lives with the shared product assets.
// Loaded once for tests that need a valid OpenType buffer (e.g. asserting
// hb.Face reports a sensible upem). For pure registry-bookkeeping tests we
// use short synthetic buffers since HarfBuzz constructors don't validate.
const INTER_TTF_PATH = join(
  __dirname,
  '../../../../../../packages/client/product/src/assets/fonts/InterVariable.ttf',
);
let interTtfBuffer: ArrayBuffer | null = null;
function loadInterTtf(): ArrayBuffer {
  if (!interTtfBuffer) {
    const data = readFileSync(INTER_TTF_PATH);
    interTtfBuffer = data.buffer.slice(
      data.byteOffset,
      data.byteOffset + data.byteLength,
    );
  }
  // Each test gets its own slice so SHA-256 is identical but the registry
  // doesn't accidentally share buffer-identity assumptions.
  return interTtfBuffer.slice(0);
}

function loadInterBoldTtf(): ArrayBuffer {
  const data = readFileSync(join(INTER_TTF_PATH, '../InterVariable-Bold.ttf'));
  // Every call owns a fresh exact-byte buffer, independent of Node's buffer pool.
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
}

async function importRegistry() {
  return import('../../../../src/shapes/text/harfbuzzjs/fontRegistry');
}

describe('harfbuzzjs Font registry', () => {
  beforeEach(() => {
    vi.resetModules();

    // A `function`, not an arrow: the registry calls it with `new`.
    fontFaceCtor = vi.fn(function (
      family: string,
      source: ArrayBuffer,
      descriptors?: {
        weight?: string;
        style?: string;
        unicodeRange?: string;
      },
    ): FakeFontFace {
      return {
        family,
        source,
        descriptors,
        load: vi.fn().mockResolvedValue({ family }),
      };
    });
    documentFontsAdd = vi.fn();
    documentFontsDelete = vi.fn();

    vi.stubGlobal('FontFace', fontFaceCtor);
    // jsdom already has a `document` global. Patch only the `fonts` slot so
    // the rest of the DOM stays intact for any other code under test.
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { add: documentFontsAdd, delete: documentFontsDelete },
    });
  });

  it('conditional registration preserves a real live text consumer and permits restore after disposal', async () => {
    const { registerFont, getRegistered, onFontRegistered } =
      await importRegistry();
    const { createNode, DEFAULT_TEXT_CREATION_PROPERTIES } =
      await import('@repo/engine/nodes');
    const { createStandaloneSceneGraph } = await import('@repo/engine/testing');
    const { textNodeIdsUsingFont } =
      await import('../../../../src/shapes/text/fontReadyInvalidation');
    const original = loadInterTtf();
    const other = loadInterBoldTtf();
    const family = 'Live clipboard owner';
    await registerFont(family, original);
    const before = getRegistered(family)!;
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      createNode(
        'text',
        {},
        {
          creationProperties: {
            ...DEFAULT_TEXT_CREATION_PROPERTIES,
            fontFamily: family,
          },
          content: { textContent: 'Active face' },
        },
      ),
    );
    const dispose = onFontRegistered(
      () => {},
      (entry) => textNodeIdsUsingFont(graph, entry).length > 0,
    );
    const adds = documentFontsAdd.mock.calls.length;
    await expect(
      registerFont(family, other, { preserveLiveConsumers: true }),
    ).rejects.toThrow('in use');
    expect(getRegistered(family) === before).toBe(true);
    expect(documentFontsAdd.mock.calls.length).toBe(adds);
    dispose();
    const restored = await registerFont(family, other, {
      preserveLiveConsumers: true,
    });
    expect(getRegistered(family)?.hash).toBe(restored);
    expect(restored === before.hash).toBe(false);
  });

  it('conditional publication refuses a normal registration racing while the browser candidate loads', async () => {
    const { registerFont, getRegistered } = await importRegistry();
    const original = loadInterTtf();
    const other = loadInterBoldTtf();
    const family = 'Racing clipboard owner';
    await registerFont(family, original);
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    fontFaceCtor.mockImplementationOnce(function (
      name: string,
      source: ArrayBuffer,
    ) {
      return {
        family: name,
        source,
        load: async () => {
          entered();
          await barrier;
        },
      };
    });
    const candidate = registerFont(family, other, {
      preserveLiveConsumers: true,
    });
    const rejected = expect(candidate).rejects.toThrow('changed');
    await started;
    // A distinct fallback role forces an ordinary canonical replacement using
    // the same valid body, without inventing a third font or private registry mutation.
    await registerFont(family, original, { isFallback: true });
    const before = getRegistered(family)!;
    const adds = documentFontsAdd.mock.calls.length;
    release();
    await rejected;
    expect(getRegistered(family) === before).toBe(true);
    expect(documentFontsAdd.mock.calls.length).toBe(adds);
  });

  it('rechecks live channel ownership after loading and removes it only on channel disposal', async () => {
    const { registerFont, getRegistered } = await importRegistry();
    const { createFontPushChannel } =
      await import('../../../../src/render-core/channels/fontPushChannel');
    const original = loadInterTtf();
    const other = loadInterBoldTtf();
    const family = 'Late live clipboard owner';
    await registerFont(family, original);
    const before = getRegistered(family)!;
    let active = false;
    const dispose = createFontPushChannel({
      getCore: () => null,
      getSerializer: () => null,
      usesFont: (entry) => active && entry.family === family,
    }).install();
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    fontFaceCtor.mockImplementationOnce(function (
      name: string,
      source: ArrayBuffer,
    ) {
      return {
        family: name,
        source,
        load: async () => {
          entered();
          await barrier;
        },
      };
    });
    const candidate = registerFont(family, other, {
      preserveLiveConsumers: true,
    });
    const rejected = expect(candidate).rejects.toThrow('in use');
    await started;
    active = true;
    const adds = documentFontsAdd.mock.calls.length;
    release();
    await rejected;
    expect(getRegistered(family) === before).toBe(true);
    expect(documentFontsAdd.mock.calls.length).toBe(adds);
    dispose();
    await registerFont(family, other, { preserveLiveConsumers: true });
    expect(getRegistered(family) === before).toBe(false);
  });

  it.each(['load', 'publish'])(
    'conditional %s failure leaves the occupied canonical slot intact',
    async (stage) => {
      const { registerFont, getRegistered } = await importRegistry();
      const family = `Failed clipboard ${stage}`;
      await registerFont(family, loadInterTtf());
      const before = getRegistered(family)!;
      const other = loadInterBoldTtf();
      if (stage === 'load') {
        fontFaceCtor.mockImplementationOnce(function (
          name: string,
          source: ArrayBuffer,
        ) {
          return {
            family: name,
            source,
            load: async () => {
              throw new Error('load failed');
            },
          };
        });
      } else
        documentFontsAdd.mockImplementationOnce(() => {
          throw new Error('publish failed');
        });
      await expect(
        registerFont(family, other, { preserveLiveConsumers: true }),
      ).rejects.toThrow(`${stage} failed`);
      expect(getRegistered(family) === before).toBe(true);
      expect(
        documentFontsDelete.mock.calls.some(
          ([face]) => face === before.fontFace,
        ),
      ).toBe(false);
    },
  );

  it('conditional compatibility includes Unicode subset coverage and variation axes', async () => {
    const { registerFont, getRegisteredAllSubsets, onFontRegistered } =
      await importRegistry();
    const family = 'Clipboard subset metadata';
    const body = loadInterTtf();
    await registerFont(family, body, {
      subsetTag: 'latin',
      unicodeRange: 'U+0000-00FF',
      axes: { wght: 400 },
    });
    const before = getRegisteredAllSubsets(family)[0]!;
    const dispose = onFontRegistered(
      () => {},
      (entry) => entry.family === family,
    );
    await expect(
      registerFont(family, body, {
        subsetTag: 'latin',
        unicodeRange: 'U+0100-01FF',
        axes: { wght: 700 },
        preserveLiveConsumers: true,
      }),
    ).rejects.toThrow('in use');
    expect(getRegisteredAllSubsets(family)[0] === before).toBe(true);
    dispose();
  });

  it('publishes a weight axis only for a binary that has one', async () => {
    // Callers stamp `wght` on every slot; on a static face it would read as
    // variable and the face would be reused (and stored) at other weights.
    const { registerFont, getRegistered } = await importRegistry();
    const { syntheticFontFace } = await import('@repo/workspace/testing');
    const staticBold = syntheticFontFace({ weightClass: 700 });
    await registerFont('Static axes', staticBold.slice().buffer, {
      weight: 700,
      axes: { wght: 700 },
    });
    await registerFont('Static axes', staticBold.slice().buffer, {
      weight: 300,
      axes: { wght: 300, opsz: 14 },
    });
    await registerFont('Variable axes', loadInterTtf(), {
      weight: 300,
      axes: { wght: 300 },
    });
    expect(getRegistered('Static axes', 700, false)!.defaultAxes).toBe(
      undefined,
    );
    expect(getRegistered('Static axes', 300, false)!.defaultAxes).toEqual({
      opsz: 14,
    });
    expect(getRegistered('Variable axes', 300, false)!.defaultAxes).toEqual({
      wght: 300,
    });
  });

  it('does not publish a conditional browser candidate from a retired registry generation', async () => {
    const { registerFont, clearFontRegistry, getRegistered, onFontRegistered } =
      await importRegistry();
    const family = 'Retired clipboard candidate';
    await registerFont(family, loadInterTtf());
    const other = loadInterBoldTtf();
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    fontFaceCtor.mockImplementationOnce(function (
      name: string,
      source: ArrayBuffer,
    ) {
      return {
        family: name,
        source,
        load: async () => {
          entered();
          await barrier;
        },
      };
    });
    const registered = vi.fn();
    const dispose = onFontRegistered(registered);
    const candidate = registerFont(family, other, {
      preserveLiveConsumers: true,
    });
    await started;
    clearFontRegistry();
    const adds = documentFontsAdd.mock.calls.length;
    release();
    await candidate;
    expect(getRegistered(family) === null).toBe(true);
    expect(documentFontsAdd.mock.calls.length).toBe(adds);
    expect(registered).not.toHaveBeenCalled();
    dispose();
  });

  it.each([false, true])(
    'conditional cache pressure preserves live faces (all live: %s)',
    async (allLive) => {
      const {
        registerFont,
        getCurrentCap,
        getAllRegistered,
        onFontRegistered,
        getRegistered,
      } = await importRegistry();
      const body = loadInterTtf();
      const cap = getCurrentCap();
      for (let index = 0; index < cap; index++)
        await registerFont(`Cache face ${index}`, body);
      const original = getAllRegistered();
      const liveFamilies = new Set(
        original
          .filter(
            (entry) => allLive || entry.family !== `Cache face ${cap - 1}`,
          )
          .map((entry) => entry.family),
      );
      const dispose = onFontRegistered(
        () => {},
        (entry) => liveFamilies.has(entry.family),
      );
      if (allLive) {
        await expect(
          registerFont('Clipboard overflow', body, {
            preserveLiveConsumers: true,
          }),
        ).rejects.toThrow('only live');
        expect(
          getAllRegistered().every((entry, index) => entry === original[index]),
        ).toBe(true);
      } else {
        await registerFont('Clipboard overflow', body, {
          preserveLiveConsumers: true,
        });
        expect(getRegistered('Cache face 0') === original[0]).toBe(true);
        expect(getRegistered(`Cache face ${cap - 1}`) === null).toBe(true);
        expect(getRegistered('Clipboard overflow') !== null).toBe(true);
        expect(getAllRegistered().length).toBe(cap);
      }
      dispose();
    },
  );

  it('preserves an actually selected fallback face for real uncovered text', async () => {
    const { registerFont, onFontRegistered, getRegistered } =
      await importRegistry();
    const { createNode, DEFAULT_TEXT_CREATION_PROPERTIES } =
      await import('@repo/engine/nodes');
    const { createStandaloneSceneGraph } = await import('@repo/engine/testing');
    const { textNodeIdsUsingFont } =
      await import('../../../../src/shapes/text/fontReadyInvalidation');
    const body = loadInterTtf();
    await registerFont('Clipboard primary', body);
    await registerFont('Clipboard fallback', body, { isFallback: true });
    const before = getRegistered('Clipboard fallback')!;
    const graph = createStandaloneSceneGraph();
    const text = createNode(
      'text',
      {},
      {
        creationProperties: {
          ...DEFAULT_TEXT_CREATION_PROPERTIES,
          fontFamily: 'Clipboard primary',
        },
        content: { textContent: String.fromCodePoint(0x10ffff) },
      },
    );
    graph.addNode(text);
    expect(textNodeIdsUsingFont(graph, before)).toEqual([text.id]);
    const dispose = onFontRegistered(
      () => {},
      (entry) => textNodeIdsUsingFont(graph, entry).length > 0,
    );
    const other = loadInterBoldTtf();
    await expect(
      registerFont('Clipboard fallback', other, {
        isFallback: true,
        preserveLiveConsumers: true,
      }),
    ).rejects.toThrow('in use');
    expect(getRegistered('Clipboard fallback') === before).toBe(true);
    dispose();
  });

  it('refuses an ambiguous physical slot left by two racing normal registrations', async () => {
    const { registerFont, getRegisteredAllSubsets } = await importRegistry();
    const family = 'Ambiguous normal font slot';
    const original = loadInterTtf();
    const other = loadInterBoldTtf();
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    fontFaceCtor.mockImplementationOnce(function (
      name: string,
      source: ArrayBuffer,
    ) {
      return {
        family: name,
        source,
        load: async () => {
          entered();
          await barrier;
        },
      };
    });
    const first = registerFont(family, original);
    await started;
    await registerFont(family, other);
    release();
    await first;
    const before = getRegisteredAllSubsets(family);
    expect(before.length).toBe(2);
    const adds = documentFontsAdd.mock.calls.length;
    await expect(
      registerFont(family, original, { preserveLiveConsumers: true }),
    ).rejects.toThrow('ambiguous');
    expect(
      getRegisteredAllSubsets(family).every(
        (entry, index) => entry === before[index],
      ),
    ).toBe(true);
    expect(documentFontsAdd.mock.calls.length).toBe(adds);
  });

  it.each([
    ['overlapping', 'U+0000-00FF', true],
    ['disjoint', 'U+0400-04FF', false],
  ] as const)(
    'protects a live canonical face from a %s new subset while allowing disjoint coverage',
    async (_label, range, shouldRefuse) => {
      const {
        registerFont,
        clearFontRegistry,
        getRegistered,
        getCoveringFont,
        onFontRegistered,
      } = await importRegistry();
      const { createNode, DEFAULT_TEXT_CREATION_PROPERTIES } =
        await import('@repo/engine/nodes');
      const { createStandaloneSceneGraph } =
        await import('@repo/engine/testing');
      const { textNodeIdsUsingFont } =
        await import('../../../../src/shapes/text/fontReadyInvalidation');
      const family = 'Clipboard cross-subset safety';
      const capturedBody = loadInterTtf();
      const capturedOptions = {
        subsetTag: 'copied-subset',
        unicodeRange: range,
      };
      const capturedHash = await registerFont(
        family,
        capturedBody,
        capturedOptions,
      );
      // The source registration is retired; only immutable captured bytes/options
      // remain when another canvas establishes its own canonical body.
      clearFontRegistry();
      const liveBody = loadInterBoldTtf();
      await registerFont(family, liveBody);
      const before = getRegistered(family)!;
      const graph = createStandaloneSceneGraph();
      graph.addNode(
        createNode(
          'text',
          {},
          {
            creationProperties: {
              ...DEFAULT_TEXT_CREATION_PROPERTIES,
              fontFamily: family,
            },
            content: { textContent: 'Active Latin A' },
          },
        ),
      );
      const dispose = onFontRegistered(
        () => {},
        (entry) => textNodeIdsUsingFont(graph, entry).length > 0,
      );
      let failure: unknown;
      try {
        await registerFont(family, capturedBody, {
          ...capturedOptions,
          preserveLiveConsumers: true,
        });
      } catch (error) {
        failure = error;
      }
      expect(getRegistered(family) === before).toBe(true);
      // Actual subset selection, rather than merely checking canonical slot identity.
      expect(getCoveringFont(family, 400, false, 0x41)?.hash).toBe(before.hash);
      if (shouldRefuse) expect(failure).toBeInstanceOf(Error);
      else {
        expect(failure).toBeUndefined();
        expect(getCoveringFont(family, 400, false, 0x410)?.hash).toBe(
          capturedHash,
        );
      }
      dispose();
    },
  );

  it('owns one immutable resource leaf from the exact bytes admitted before registration awaits', async () => {
    const { sha256, isCanonicalByteArray } = await import('@repo/shared');
    const { registerFont, getRegistered, getAllRegistered, clearFontRegistry } =
      await importRegistry();
    const source = new Uint8Array([1, 2, 255]);
    const registration = registerFont('Owned binary', source.buffer);
    source.fill(17);
    const hash = await registration;
    const entry = getRegistered('Owned binary')!;
    expect(new Uint8Array(entry.buffer)).toEqual(new Uint8Array([1, 2, 255]));
    // Read the resource leaf only after mutating both externally reachable buffers.
    new Uint8Array(entry.buffer).fill(23);
    const bytes = entry.resourceBytes;
    expect(hash).toBe(sha256(new Uint8Array([1, 2, 255])));
    expect(bytes).toEqual([1, 2, 255]);
    expect(isCanonicalByteArray(bytes)).toBe(true);
    expect(Object.isFrozen(bytes)).toBe(true);
    expect(entry.resourceBytes).toBe(bytes);

    const repeated = await registerFont(
      'Owned binary',
      new Uint8Array([1, 2, 255]).buffer,
    );
    expect(repeated).toBe(hash);
    expect(getRegistered('Owned binary')!.resourceBytes).toBe(bytes);
    await registerFont('Owned binary', new Uint8Array([4, 5, 6]).buffer);
    const replacement = getRegistered('Owned binary')!;
    expect(replacement.resourceBytes).toEqual([4, 5, 6]);
    expect(replacement.resourceBytes).not.toBe(bytes);
    expect(bytes).toEqual([1, 2, 255]);
    const replacementBytes = replacement.resourceBytes;
    await registerFont('Another slot', new Uint8Array([2]).buffer);
    expect(getAllRegistered()).toHaveLength(2);
    documentFontsDelete.mockClear();
    clearFontRegistry();
    expect(documentFontsDelete).toHaveBeenCalledTimes(2);
    expect(getRegistered('Owned binary')).toBeNull();
    expect(getRegistered('Another slot')).toBeNull();
    expect(getAllRegistered()).toEqual([]);
    await registerFont('Owned binary', new Uint8Array([4, 5, 6]).buffer);
    expect(getRegistered('Owned binary')!.resourceBytes).not.toBe(
      replacementBytes,
    );
  });

  it('enforces the render resource byte limit before expanding a registered binary into JSON bytes', async () => {
    const { NATIVE_SCENE_RESOURCE_LIMITS } =
      await import('@repo/engine/serialization');
    const { registerFont, getRegistered } = await importRegistry();
    await registerFont(
      'Oversized render resource',
      new ArrayBuffer(NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes + 1),
    );
    expect(
      () => getRegistered('Oversized render resource')!.resourceBytes,
    ).toThrow('exceed limit');
  });

  it('reads actual font coverage and memoizes both lookup forms after a cold registry', async () => {
    const { registerFont, getRegistered, isCodepointCoveredByCmap } =
      await importRegistry();
    const { checkCodepointsCovered, glyphIdCovers, isCodepointCoveredByFont } =
      await import('../../../../src/shapes/text/harfbuzzjs/coverageCheck');
    const { getHarfBuzz } =
      await import('../../../../src/shapes/text/harfbuzzjs/loader');
    expect(getHarfBuzz()).toBeNull();
    const coldFont = {} as Parameters<typeof isCodepointCoveredByFont>[0];
    expect(isCodepointCoveredByFont(coldFont, 0x41)).toBeNull();
    expect(checkCodepointsCovered(coldFont, [0x41, 0x42, 0x43])).toEqual([
      null,
      null,
      null,
    ]);
    expect(getRegistered('Nonexistent')).toBeNull();
    expect(isCodepointCoveredByCmap('Nope', 400, false, 0x41)).toBeNull();
    const buf = loadInterTtf();
    const hash = await registerFont('Inter', buf, { weight: 400 });
    const entry = getRegistered('Inter', 400, false);
    expect(entry).not.toBeNull();
    expect(entry!.hash).toBe(hash);
    expect(entry!.family).toBe('Inter');
    expect(entry!.weight).toBe(400);
    expect(entry!.italic).toBe(false);
    // Real Inter Variable TTF: hb.Face must report a non-zero upem (Inter is 2048).
    expect(entry!.face.upem).toBeGreaterThan(0);
    // hb.Font built from that face: cmap lookup for 'A' returns a glyph id.
    const glyphA = entry!.font.glyph(0x41);
    expect(typeof glyphA).toBe('number');
    expect(glyphA!).toBeGreaterThan(0);
    expect(isCodepointCoveredByFont(coldFont, 0x41)).toBe(false);
    expect(glyphIdCovers(5)).toBe(true);
    expect(glyphIdCovers(1)).toBe(true);
    expect(glyphIdCovers(0)).toBe(false);
    expect(glyphIdCovers(undefined)).toBe(false);

    const cmap = vi.spyOn(entry!.font, 'nominalGlyph');
    try {
      expect(isCodepointCoveredByFont(entry!.font, 0x48)).toBe(true);
      expect(cmap).toHaveBeenCalledExactlyOnceWith(0x48);
      expect(isCodepointCoveredByFont(entry!.font, 0x48)).toBe(true);
      expect(cmap).toHaveBeenCalledExactlyOnceWith(0x48);

      expect(checkCodepointsCovered(entry!.font, [0x48, 0x41, 0x4e2d])).toEqual(
        [true, true, false],
      );
      const clusters = [0x48, 0x65, 0x6c, 0x6f];
      expect(checkCodepointsCovered(entry!.font, clusters)).toEqual([
        true,
        true,
        true,
        true,
      ]);
      cmap.mockClear();
      expect(checkCodepointsCovered(entry!.font, clusters)).toEqual([
        true,
        true,
        true,
        true,
      ]);
      expect(cmap).not.toHaveBeenCalled();
      cmap.mockImplementationOnce(() => {
        throw new Error('unreadable cmap');
      });
      expect(isCodepointCoveredByFont(entry!.font, 0x10ffff)).toBe(false);
      expect(isCodepointCoveredByFont(entry!.font, 0x10ffff)).toBe(false);
      expect(cmap).toHaveBeenCalledExactlyOnceWith(0x10ffff);
    } finally {
      cmap.mockRestore();
    }

    // The registry can answer from a real cmap instead of declared ranges.
    await registerFont('Stub', new Uint8Array([0, 1, 2, 3]).buffer, {
      weight: 400,
    });
    expect(isCodepointCoveredByCmap('Stub', 400, false, 0x41)).toBe(false);
  });

  it('separates canonical and subset entries and passes exact browser ranges', async () => {
    const {
      registerFont,
      getRegistered,
      getRegisteredAllSubsets,
      isCodepointCovered,
    } = await importRegistry();
    await registerFont('Inter', new Uint8Array([1]).buffer, { weight: 400 });
    await registerFont('Inter', new Uint8Array([2]).buffer, {
      weight: 400,
      subsetTag: 'latin-ext',
      unicodeRange: 'U+0100-017F',
    });
    const canonical = getRegistered('Inter', 400, false);
    expect(canonical).not.toBeNull();
    expect(canonical!.subsetTag).toBeUndefined();
    expect(isCodepointCovered('Inter', 400, false, 0x0105)).toBe(true);
    expect(isCodepointCovered('Inter', 400, false, 0x0041)).toBe(false);
    expect(isCodepointCovered('Roboto', 400, false, 0x0105)).toBe(false);

    await registerFont('Inter', new Uint8Array([3]).buffer, {
      weight: 400,
      subsetTag: 'cyrillic',
      unicodeRange: 'U+0400-04FF',
    });
    const all = getRegisteredAllSubsets('Inter', 400, false);
    expect(all).toHaveLength(3);
    const tags = all.map((e) => e.subsetTag ?? '<canonical>').sort();
    expect(tags).toEqual(['<canonical>', 'cyrillic', 'latin-ext']);
    const descriptors = fontFaceCtor.mock.calls.at(
      -1,
    )?.[2] as FakeFontFace['descriptors'];
    expect(descriptors?.unicodeRange).toBe('U+0400-04FF');
  });

  it('does not let an in-flight font from a cleared workspace repopulate the registry', async () => {
    let finishOldLoad!: () => void;
    const oldLoad = new Promise<void>((resolve) => {
      finishOldLoad = resolve;
    });
    let oldFace: FakeFontFace | undefined;
    fontFaceCtor.mockImplementationOnce(function (
      family: string,
      source: ArrayBuffer,
      descriptors?: FakeFontFace['descriptors'],
    ): FakeFontFace {
      oldFace = {
        family,
        source,
        descriptors,
        load: vi.fn(() => oldLoad),
      };
      return oldFace;
    });

    const { registerFont, clearFontRegistry, getRegistered } =
      await importRegistry();
    const bytes = new Uint8Array([5, 6, 7, 8]).buffer;
    const staleRegistration = registerFont('Workspace Font', bytes);
    await vi.waitFor(() => expect(oldFace).toBeDefined());

    clearFontRegistry();
    // The cleared in-flight identity must not coalesce a registration owned by
    // the next workspace.
    const currentRegistration = registerFont('Workspace Font', bytes);
    await currentRegistration;
    const currentFace = getRegistered('Workspace Font')?.fontFace;
    expect(currentFace).toBe(fontFaceCtor.mock.results[1]?.value);

    finishOldLoad();
    await staleRegistration;

    expect(getRegistered('Workspace Font')?.fontFace).toBe(currentFace);
    expect(documentFontsDelete).toHaveBeenCalledWith(oldFace);
  });

  it('concurrent registerFont calls with same key + buffer coalesce (single FontFace add)', async () => {
    const { registerFont } = await importRegistry();
    const buf = new Uint8Array([5, 6, 7, 8]).buffer;
    const [h1, h2, h3] = await Promise.all([
      registerFont('Coalesce', buf, { weight: 400 }),
      registerFont('Coalesce', buf, { weight: 400 }),
      registerFont('Coalesce', buf, { weight: 400 }),
    ]);
    expect(h1).toBe(h2);
    expect(h2).toBe(h3);
    // FontFace constructor + document.fonts.add invoked exactly once despite
    // three concurrent callers: proves the in-flight coalescer.
    expect(fontFaceCtor).toHaveBeenCalledTimes(1);
    expect(documentFontsAdd).toHaveBeenCalledTimes(1);
  });

  it('different buffer for same (family, weight, italic) tears down previous entry', async () => {
    const { registerFont, getRegistered } = await importRegistry();
    const buf1 = new Uint8Array([1]).buffer;
    const buf2 = new Uint8Array([2]).buffer;
    const h1 = await registerFont('Replace', buf1, { weight: 400 });
    const firstFontFace = fontFaceCtor.mock.results[0]?.value as FakeFontFace;
    const h2 = await registerFont('Replace', buf2, { weight: 400 });
    expect(h1).not.toBe(h2);
    expect(getRegistered('Replace', 400, false)?.hash).toBe(h2);
    // The previous FontFace was removed from document.fonts as part of the
    // teardown.
    expect(documentFontsDelete).toHaveBeenCalledWith(firstFontFace);
    expect(fontFaceCtor).toHaveBeenCalledTimes(2);
  });

  it('evicts the oldest face and promotes an explicitly read slot to MRU', async () => {
    const { registerFont, getRegistered, getCurrentCap } =
      await importRegistry();

    // Register one MORE slot than the current cap allows; each slot uses
    // a unique family so they don't collapse into one entry. `currentDocFontCount`
    // is left at its 0 baseline so the cap equals the BASE cap.
    const cap = getCurrentCap();
    const overflow = cap + 1;
    let evictedBytes: readonly number[] | undefined;
    expect(documentFontsDelete.mock.calls.length).toBe(0);

    for (let i = 0; i < overflow; i++) {
      await registerFont(`Family${i}`, new Uint8Array([i & 0xff]).buffer, {
        weight: 400,
      });
      if (i === 0) evictedBytes = getRegistered('Family0')!.resourceBytes;
    }

    // The first family is evicted; the rest remain.
    expect(getRegistered('Family0', 400, false)).toBeNull();
    expect(getRegistered(`Family${overflow - 1}`, 400, false)).not.toBeNull();
    // document.fonts.delete fired exactly once, for the evicted FontFace.
    expect(documentFontsDelete).toHaveBeenCalledTimes(1);
    const deletedFace = documentFontsDelete.mock.calls[0]![0] as FakeFontFace;
    expect(deletedFace.family).toBe('Family0');

    // Explicitly looking up the oldest survivor moves it behind all others.
    expect(getRegistered('Family1', 400, false)).not.toBeNull();
    await registerFont('FamilyNew', new Uint8Array([0xff]).buffer, {
      weight: 400,
    });
    expect(getRegistered('Family1', 400, false)).not.toBeNull();
    expect(getRegistered('Family2', 400, false)).toBeNull();
    expect(
      documentFontsDelete.mock.calls.map(
        ([face]) => (face as FakeFontFace).family,
      ),
    ).toEqual(['Family0', 'Family2']);
    // Re-admission owns a new leaf; a consumer's old immutable value stays valid.
    await registerFont('Family0', new Uint8Array([0]).buffer);
    expect(getRegistered('Family0')!.resourceBytes).not.toBe(evictedBytes);
    expect(evictedBytes).toEqual([0]);
  });

  it('holds an active working set and returns to the base eviction cap on dispose', async () => {
    const {
      registerFont,
      getRegistered,
      setCurrentDocFontCount,
      getCurrentCap,
    } = await importRegistry();
    // Pick a doc font count that comfortably exceeds the BASE cap so we
    // know the dynamic cap is doing the work. BASE cap is
    // calculateActiveFontCap() * 2 (typically 32 in test env where
    // navigator.deviceMemory is absent → 4GB fallback).
    const baseCap = getCurrentCap();
    const docCount = baseCap + 20;
    setCurrentDocFontCount(docCount);
    // Cap grew to docCount + buffer (10) since that exceeds baseCap.
    expect(getCurrentCap()).toBe(docCount + 10);

    for (let i = 0; i < docCount + 10; i++) {
      await registerFont(`Family${i}`, new Uint8Array([i & 0xff]).buffer, {
        weight: 400,
      });
    }

    // No eviction: the doc's full working set survives even though it
    // exceeds the BASE cap.
    expect(documentFontsDelete).not.toHaveBeenCalled();
    for (let i = 0; i < docCount + 10; i++) {
      expect(getRegistered(`Family${i}`, 400, false)).not.toBeNull();
    }

    // Leave room for another insert under the active cap. With a stale cap,
    // the same first insert after dispose would now leave Family0 untouched.
    setCurrentDocFontCount(docCount + 10);
    expect(getCurrentCap()).toBe(docCount + 20);
    expect(documentFontsDelete).not.toHaveBeenCalled();

    setCurrentDocFontCount(0);
    expect(getCurrentCap()).toBe(baseCap);
    expect(getCurrentCap()).toBeLessThan(docCount);
    expect(documentFontsDelete).not.toHaveBeenCalled();
    await registerFont('NewFont', new Uint8Array([0xfe]).buffer);
    expect(documentFontsDelete).toHaveBeenCalled();
    expect(getRegistered('Family0', 400, false)).toBeNull();
  });

  it('dynamic cap respects HARD_CAP: pathological docs hit the ceiling', async () => {
    const {
      registerFont,
      getRegistered,
      setCurrentDocFontCount,
      getCurrentCap,
      FONT_REGISTRY_HARD_CAP,
    } = await importRegistry();
    // Silence the one-shot console.warn the setter fires for over-ceiling docs.
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    setCurrentDocFontCount(250);
    expect(getCurrentCap()).toBe(FONT_REGISTRY_HARD_CAP);
    expect(warnSpy).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 250; i++) {
      await registerFont(`Family${i}`, new Uint8Array([i & 0xff]).buffer, {
        weight: 400,
      });
    }

    // Exactly HARD_CAP entries remain: the rest were evicted oldest-first.
    let remaining = 0;
    for (let i = 0; i < 250; i++) {
      if (getRegistered(`Family${i}`, 400, false) !== null) remaining += 1;
    }
    expect(remaining).toBe(FONT_REGISTRY_HARD_CAP);
    // The most-recently-registered families survive.
    expect(getRegistered('Family249', 400, false)).not.toBeNull();
    expect(getRegistered('Family0', 400, false)).toBeNull();
    warnSpy.mockRestore();
  });

  it('derives the base cap from device memory and bounds accumulation across small documents', async () => {
    const {
      registerFont,
      getRegistered,
      setCurrentDocFontCount,
      getCurrentCap,
    } = await importRegistry();
    const { calculateActiveFontCap } =
      await import('../../../../src/shapes/text/harfbuzzjs/calculateActiveFontCap');
    const navigatorDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      'navigator',
    )!;
    try {
      for (const [deviceMemory, expected] of [
        [2, 8],
        [4, 16],
        [8, 25],
        [32, 25],
        [undefined, 16],
        [Number.NaN, 16],
        [0, 16],
        [-1, 16],
      ] as const) {
        Object.defineProperty(globalThis, 'navigator', {
          value: { ...globalThis.navigator, deviceMemory },
          configurable: true,
        });
        expect(calculateActiveFontCap(), `deviceMemory=${deviceMemory}`).toBe(
          expected,
        );
        expect(
          getCurrentCap(),
          `registry cap with deviceMemory=${deviceMemory}`,
        ).toBe(expected * 2);
      }
    } finally {
      Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
    }

    // Each doc references just 5 fonts; with buffer (10) added that's
    // well under the BASE cap, so the cap stays at BASE.
    const baseCap = getCurrentCap();
    // Doc count drives the cap above baseCap only when count + buffer
    // exceeds baseCap; 5 + 10 = 15 must be below baseCap for this test
    // to exercise the cross-doc accumulation path.
    expect(15).toBeLessThan(baseCap);

    // Register fonts across docsToOverflow + 2 distinct docs to ensure
    // we accumulate strictly more than baseCap unique fonts.
    const fontsPerDoc = 5;
    const docsToOverflow = Math.ceil(baseCap / fontsPerDoc) + 1;
    let registered = 0;
    for (let doc = 0; doc < docsToOverflow; doc++) {
      setCurrentDocFontCount(fontsPerDoc);
      for (let i = 0; i < fontsPerDoc; i++) {
        await registerFont(
          `Doc${doc}-Font${i}`,
          new Uint8Array([doc, i]).buffer,
          {
            weight: 400,
          },
        );
        registered += 1;
      }
    }
    expect(registered).toBeGreaterThan(baseCap);

    // Cap dominated by baseCap → eviction fired once we crossed it.
    expect(documentFontsDelete.mock.calls.length).toBeGreaterThan(0);
    // The most-recently-registered doc survives in full.
    const lastDoc = docsToOverflow - 1;
    expect(getRegistered(`Doc${lastDoc}-Font0`, 400, false)).not.toBeNull();
    expect(getRegistered(`Doc${lastDoc}-Font4`, 400, false)).not.toBeNull();
    // The oldest doc's first font is the oldest entry → evicted first.
    expect(getRegistered('Doc0-Font0', 400, false)).toBeNull();
  });
});

it('invalidates authored text only for the exact face and its subset coverage', async () => {
  vi.resetModules();
  const { textNodeIdsUsingFont } =
    await import('../../../../src/shapes/text/fontReadyInvalidation');
  const { createStandaloneSceneGraph, createTestNode } =
    await import('@repo/engine/testing');
  const { textSchema } = await import('@repo/engine/nodes');
  const { prosemirrorJSONToYXmlFragment } = await import('y-prosemirror');
  const graph = createStandaloneSceneGraph();

  function addText(
    id: string,
    family: string,
    weight: number,
    italic: boolean,
    text = id,
  ): void {
    const node = createTestNode('text');
    node.id = id;
    const marks = [
      textSchema.marks.fontFamily!.create({ value: family }),
      textSchema.marks.fontWeight!.create({ value: weight }),
      textSchema.marks.fontStyle!.create({
        value: italic ? 'italic' : 'normal',
      }),
    ];
    const doc = textSchema.nodes.doc!.create(null, [
      textSchema.nodes.paragraph!.create(null, [textSchema.text(text, marks)]),
    ]);
    prosemirrorJSONToYXmlFragment(
      textSchema,
      doc.toJSON(),
      node.components.text!.doc,
    );
    graph.addNode(node);
  }

  try {
    addText('match', 'Inter', 700, true);
    addText('wrong-weight', 'Inter', 400, true);
    addText('wrong-style', 'Inter', 700, false);
    addText('wrong-family', 'Roboto', 700, true);
    const rect = createTestNode('rect');
    rect.id = 'not-text';
    graph.addNode(rect);
    addText('latin', 'Remote', 400, false, 'Hello');
    addText('cyrillic', 'Remote', 400, false, 'Привет');

    expect(
      textNodeIdsUsingFont(graph, {
        family: 'Inter',
        weight: 700,
        italic: true,
      }),
    ).toEqual(['match']);
    expect(
      textNodeIdsUsingFont(graph, {
        family: 'Remote',
        weight: 400,
        italic: false,
        unicodeRanges: [[0x0000, 0x00ff]],
      }),
    ).toEqual(['latin']);
  } finally {
    graph.destroy();
  }
});
