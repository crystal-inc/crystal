/**
 * Tests for the IndexedDB font cache. Uses fake-indexeddb to drive a real
 * IDB factory under node/jsdom without any browser. Each test resets the
 * fake factory so cases are independent.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';

import {
  loadCachedFonts,
  loadCachedFontBinary,
  persistFont,
  touchFont,
  type CachedFontEntry,
  _clearAllForTests,
} from '../../../../src/shapes/text/fonts/fontPersistence';

function makeBuffer(byteLength: number, fillByte = 0): ArrayBuffer {
  const buf = new ArrayBuffer(byteLength);
  if (fillByte !== 0) new Uint8Array(buf).fill(fillByte);
  return buf;
}

function makeEntry(
  overrides: Partial<CachedFontEntry> &
    Pick<CachedFontEntry, 'family' | 'weight'>,
): CachedFontEntry {
  return {
    italic: false,
    ttf: makeBuffer(1024),
    lastUsed: Date.now(),
    source: 'google',
    ...overrides,
  };
}

beforeEach(async () => {
  // Fresh fake-indexeddb per test so a cache state from a prior case can't
  // leak across. Stubbing global.indexedDB this way matches the per-test
  // reset pattern recommended by fake-indexeddb's README.
  vi.stubGlobal('indexedDB', new IDBFactory());
  await _clearAllForTests();
});

afterEach(() => vi.restoreAllMocks());

describe('fontPersistence', () => {
  it('reads only canonical binaries for the requested tuple across both stores', async () => {
    const tuple = { family: 'Roboto', weight: 500, italic: true };
    for (const source of ['google', 'upload'] as const) {
      for (const subsetTag of [undefined, 'latin', 'cyrillic']) {
        await persistFont(
          makeEntry({
            ...tuple,
            source,
            subsetTag,
            axes: { wght: 500, wdth: 90 },
          }),
        );
      }
      await persistFont(
        makeEntry({
          family: 'Unrelated',
          weight: 400,
          source,
          ttf: makeBuffer(1024 * 1024),
        }),
      );
      await persistFont(makeEntry({ ...tuple, weight: 700, source }));
      await persistFont(makeEntry({ ...tuple, italic: false, source }));
    }
    const getAll = vi.spyOn(IDBObjectStore.prototype, 'getAll');
    const get = vi.spyOn(IDBObjectStore.prototype, 'get');

    const entries = await loadCachedFonts([tuple, { ...tuple }]);

    expect(entries).toHaveLength(4);
    expect(
      entries.map(({ source, subsetTag }) => ({ source, subsetTag })),
    ).toEqual([
      { source: 'google', subsetTag: 'latin' },
      { source: 'google', subsetTag: undefined },
      { source: 'upload', subsetTag: 'latin' },
      { source: 'upload', subsetTag: undefined },
    ]);
    for (const entry of entries) {
      expect(entry).toMatchObject({ ...tuple, axes: { wght: 500, wdth: 90 } });
      expect(entry.ttf.byteLength).toBe(1024);
    }
    expect(getAll).not.toHaveBeenCalled();
    expect(get.mock.calls.map(([key]) => key)).toEqual([
      'google|Roboto|500|italic|latin',
      'google|Roboto|500|italic|',
      'upload|Roboto|500|italic|latin',
      'upload|Roboto|500|italic|',
    ]);
  });

  it('degrades gracefully when a keyed read fails', async () => {
    await persistFont(makeEntry({ family: 'Roboto', weight: 400 }));
    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(() => {
      throw new Error('read failed');
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(
      await loadCachedFonts([{ family: 'Roboto', weight: 400, italic: false }]),
    ).toEqual([]);
  });

  it('reads canonical binaries without loading unrelated tuples or deferred subsets', async () => {
    const open = vi.spyOn(indexedDB, 'open');
    expect(await loadCachedFonts([])).toEqual([]);
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
    expect(
      await loadCachedFontBinary('MissingFont', 400, false, 'google'),
    ).toBeNull();

    const deferred = { family: 'Roboto', weight: 400, italic: false };
    const upload = { family: 'MyFont', weight: 400, italic: false };
    await persistFont(makeEntry({ ...deferred, subsetTag: 'cyrillic' }));
    await persistFont(
      makeEntry({ ...upload, source: 'upload', ttf: makeBuffer(8, 1) }),
    );
    expect(
      await loadCachedFonts([deferred, { ...deferred, family: 'Missing' }]),
    ).toEqual([]);
    const getAll = vi.spyOn(IDBObjectStore.prototype, 'getAll');
    expect(await loadCachedFonts()).toHaveLength(2);
    expect(getAll).toHaveBeenCalledTimes(2);
    expect(new Uint8Array((await loadCachedFonts([upload]))[0]!.ttf)[0]).toBe(
      1,
    );
    await persistFont(
      makeEntry({ ...upload, source: 'upload', ttf: makeBuffer(8, 2) }),
    );
    expect(new Uint8Array((await loadCachedFonts([upload]))[0]!.ttf)[0]).toBe(
      2,
    );
  });

  it('reads a cold cache and updates one durable entry without creating a duplicate', async () => {
    expect(await loadCachedFonts()).toEqual([]);
    const original = makeEntry({
      family: 'Roboto',
      weight: 400,
      ttf: makeBuffer(2048, 0xab),
      lastUsed: 1_000,
    });
    await persistFont(original);
    const entries = await loadCachedFonts();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      family: 'Roboto',
      weight: 400,
      italic: false,
      source: 'google',
    });
    expect(entries[0]!.ttf.byteLength).toBe(2048);
    expect(new Uint8Array(entries[0]!.ttf)[0]).toBe(0xab);
    await persistFont({ ...original, lastUsed: 5_000, ttf: makeBuffer(200) });
    const updated = await loadCachedFonts();
    expect(updated).toHaveLength(1);
    expect(updated[0]!.lastUsed).toBe(5_000);
    expect(updated[0]!.ttf.byteLength).toBe(200);
  });

  it('keeps canonical family, weight, italic and subset keys independent', async () => {
    await persistFont(makeEntry({ family: 'Roboto', weight: 400 }));
    await persistFont(makeEntry({ family: 'Roboto', weight: 700 }));
    await persistFont(
      makeEntry({ family: 'Roboto', weight: 400, italic: true }),
    );
    await persistFont(makeEntry({ family: 'Montserrat', weight: 400 }));
    expect(await loadCachedFonts()).toHaveLength(4);
    await persistFont(
      makeEntry({
        family: 'Montserrat',
        weight: 700,
        italic: true,
        ttf: makeBuffer(512, 0xcd),
      }),
    );
    await persistFont(
      makeEntry({
        family: 'Roboto',
        weight: 400,
        ttf: makeBuffer(8, 0x11),
        subsetTag: 'latin',
      }),
    );
    await persistFont(
      makeEntry({
        family: 'Roboto',
        weight: 400,
        ttf: makeBuffer(16, 0x22),
        subsetTag: 'cyrillic',
      }),
    );
    const robotoSubsets = (await loadCachedFonts()).filter(
      (e) => e.family === 'Roboto' && e.subsetTag !== undefined,
    );
    expect(robotoSubsets).toHaveLength(2);
    const italic = await loadCachedFontBinary(
      'Montserrat',
      700,
      true,
      'google',
    );
    expect(italic?.byteLength).toBe(512);
    expect(new Uint8Array(italic!)[0]).toBe(0xcd);
    const latin = await loadCachedFontBinary(
      'Roboto',
      400,
      false,
      'google',
      'latin',
    );
    expect(latin?.byteLength).toBe(8);
    expect(new Uint8Array(latin!)[0]).toBe(0x11);
    const cyrillic = await loadCachedFontBinary(
      'Roboto',
      400,
      false,
      'google',
      'cyrillic',
    );
    expect(cyrillic?.byteLength).toBe(16);
    expect(new Uint8Array(cyrillic!)[0]).toBe(0x22);
  });

  it('keeps cache entries through the exact count limit and evicts by last use without evicting uploads', async () => {
    await persistFont(
      makeEntry({ family: 'MyFont', weight: 400, source: 'upload' }),
    );
    // The last inserted cache entry is oldest, so insertion order cannot choose eviction.
    for (let i = 0; i < 150; i++) {
      await persistFont(
        makeEntry({ family: `F${i}`, weight: 400, lastUsed: 1_000 - i }),
      );
    }
    const cache = async () =>
      (await loadCachedFonts()).filter((entry) => entry.source === 'google');
    const initial = await cache();
    expect(initial).toHaveLength(150);
    expect(initial.find((entry) => entry.family === 'F149')).toBeDefined();
    await persistFont(
      makeEntry({
        family: 'F0',
        weight: 400,
        lastUsed: 10_000,
        ttf: makeBuffer(2048),
      }),
    );
    const updated = await cache();
    expect(updated).toHaveLength(150);
    expect(updated.find((entry) => entry.family === 'F0')?.ttf.byteLength).toBe(
      2048,
    );
    expect(updated.find((entry) => entry.family === 'F149')).toBeDefined();
    await persistFont(
      makeEntry({ family: 'Newcomer', weight: 400, lastUsed: 9_999 }),
    );
    const evicted = await cache();
    expect(evicted).toHaveLength(150);
    expect(evicted.find((entry) => entry.family === 'F149')).toBeUndefined();
    expect(evicted.find((entry) => entry.family === 'Newcomer')).toBeDefined();
    expect(evicted.find((entry) => entry.family === 'F0')).toBeDefined();

    // F148 is now the oldest, but an explicit touch keeps it through the next eviction.
    const touchTime = Date.now();
    await touchFont('F148', 400, false, 'google');
    const touched = (await cache()).find((entry) => entry.family === 'F148');
    expect(touched?.lastUsed).toBeGreaterThanOrEqual(touchTime);
    expect(touched?.lastUsed).toBeLessThanOrEqual(Date.now());
    expect(touched?.ttf.byteLength).toBe(1024);
    await persistFont(
      makeEntry({ family: 'Another', weight: 400, lastUsed: 9_998 }),
    );
    const touchedResult = await cache();
    expect(touchedResult).toHaveLength(150);
    expect(
      touchedResult.find((entry) => entry.family === 'F148'),
    ).toBeDefined();
    expect(
      touchedResult.find((entry) => entry.family === 'F147'),
    ).toBeUndefined();
    expect(
      (await loadCachedFonts())
        .filter((entry) => entry.source === 'upload')
        .map((entry) => entry.family),
    ).toEqual(['MyFont']);
  });

  it('size cap triggers eviction before entry-count cap', async () => {
    // 16 × 1MB = 16 MB > 15 MB cap, with only 16 entries (well under 150).
    // Eviction should fire on size and bring us back under 15 MB.
    const ONE_MB = 1024 * 1024;
    for (let i = 0; i < 16; i++) {
      await persistFont(
        makeEntry({
          family: `Big${i}`,
          weight: 400,
          lastUsed: i,
          ttf: makeBuffer(ONE_MB),
        }),
      );
    }
    const entries = await loadCachedFonts();
    expect(entries.length).toBeLessThan(16);
    const totalBytes = entries.reduce((sum, e) => sum + e.ttf.byteLength, 0);
    expect(totalBytes).toBeLessThanOrEqual(15 * 1024 * 1024);
    // The oldest entry (Big0, lastUsed=0) should be the first to go.
    expect(entries.find((e) => e.family === 'Big0')).toBeUndefined();
  });

  it('touches neither a missing tuple nor a tuple from the wrong store', async () => {
    await expect(
      touchFont('Ghost', 400, false, 'google'),
    ).resolves.toBeUndefined();
    expect(await loadCachedFonts()).toEqual([]);
    await persistFont(
      makeEntry({
        family: 'Roboto',
        weight: 400,
        source: 'google',
        ttf: makeBuffer(512),
        lastUsed: 1_000,
      }),
    );
    await touchFont('Roboto', 400, false, 'upload');
    const [entry, ...extra] = await loadCachedFonts();
    expect(extra).toEqual([]);
    expect(entry).toMatchObject({
      family: 'Roboto',
      source: 'google',
      lastUsed: 1_000,
    });
    expect(entry?.ttf.byteLength).toBe(512);
  });

  it('selects separate uploaded and cached bytes for the same tuple', async () => {
    await persistFont(
      makeEntry({
        family: 'Roboto',
        weight: 400,
        source: 'google',
        ttf: makeBuffer(100, 0x11),
      }),
    );
    await persistFont(
      makeEntry({
        family: 'Roboto',
        weight: 400,
        source: 'upload',
        ttf: makeBuffer(200, 0x22),
      }),
    );
    const entries = await loadCachedFonts();
    expect(entries).toHaveLength(2);
    expect(entries.find((entry) => entry.source === 'google')).toBeDefined();
    expect(entries.find((entry) => entry.source === 'upload')).toBeDefined();
    const google = await loadCachedFontBinary('Roboto', 400, false, 'google');
    const upload = await loadCachedFontBinary('Roboto', 400, false, 'upload');
    expect(google?.byteLength).toBe(100);
    expect(new Uint8Array(google!)[0]).toBe(0x11);
    expect(upload?.byteLength).toBe(200);
    expect(new Uint8Array(upload!)[0]).toBe(0x22);
  });

  it('upload entries never trigger LRU eviction even when many uploaded', async () => {
    // Insert 200 upload entries — must all persist.
    for (let i = 0; i < 200; i++) {
      await persistFont(
        makeEntry({
          family: `Upload${i}`,
          weight: 400,
          source: 'upload',
          ttf: makeBuffer(1024),
        }),
      );
    }
    const entries = await loadCachedFonts();
    const uploads = entries.filter((e) => e.source === 'upload');
    expect(uploads).toHaveLength(200);
  });

  it('reports an unavailable IndexedDB for both reads and both writes', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await loadCachedFonts()).toEqual([]);
    expect(warn).toHaveBeenCalled();
    warn.mockClear();
    expect(
      await loadCachedFonts([{ family: 'Roboto', weight: 400, italic: false }]),
    ).toEqual([]);
    expect(warn).toHaveBeenCalled();
    warn.mockClear();
    expect(await loadCachedFontBinary('X', 400, false, 'google')).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockClear();
    await expect(
      persistFont(makeEntry({ family: 'X', weight: 400 })),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockClear();
    await expect(touchFont('X', 400, false, 'google')).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });
});
