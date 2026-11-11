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
  overrides: Partial<CachedFontEntry> & Pick<CachedFontEntry, 'family' | 'weight'>,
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

describe('fontPersistence — requested tuples', () => {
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

  it('does not open IndexedDB for an empty tuple request', async () => {
    const open = vi.spyOn(indexedDB, 'open');
    expect(await loadCachedFonts([])).toEqual([]);
    expect(open).not.toHaveBeenCalled();
  });

  it('omits missing tuples and deferred subsets without removing them from the catalog', async () => {
    const tuple = { family: 'Roboto', weight: 400, italic: false };
    await persistFont(makeEntry({ ...tuple, subsetTag: 'cyrillic' }));
    await persistFont(
      makeEntry({ family: 'MyFont', weight: 400, source: 'upload' }),
    );

    expect(
      await loadCachedFonts([tuple, { ...tuple, family: 'Missing' }]),
    ).toEqual([]);
    const getAll = vi.spyOn(IDBObjectStore.prototype, 'getAll');
    expect(await loadCachedFonts()).toHaveLength(2);
    expect(getAll).toHaveBeenCalledTimes(2);
  });

  it('reads updated persisted bytes on the next request', async () => {
    const tuple = { family: 'MyFont', weight: 400, italic: false };
    await persistFont(
      makeEntry({ ...tuple, source: 'upload', ttf: makeBuffer(8, 1) }),
    );
    expect(new Uint8Array((await loadCachedFonts([tuple]))[0]!.ttf)[0]).toBe(1);
    await persistFont(
      makeEntry({ ...tuple, source: 'upload', ttf: makeBuffer(8, 2) }),
    );
    expect(new Uint8Array((await loadCachedFonts([tuple]))[0]!.ttf)[0]).toBe(2);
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

  it('degrades gracefully when IndexedDB is unavailable', async () => {
    vi.stubGlobal('indexedDB', undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(
      await loadCachedFonts([{ family: 'Roboto', weight: 400, italic: false }]),
    ).toEqual([]);
  });
});

describe('fontPersistence — basic round-trip', () => {
  it('persistFont + loadCachedFonts round-trips a google entry', async () => {
    await persistFont(
      makeEntry({ family: 'Roboto', weight: 400, ttf: makeBuffer(2048, 0xab), lastUsed: 1_000 }),
    );

    const entries = await loadCachedFonts();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.family).toBe('Roboto');
    expect(entries[0]?.weight).toBe(400);
    expect(entries[0]?.italic).toBe(false);
    expect(entries[0]?.source).toBe('google');
    expect(entries[0]?.ttf.byteLength).toBe(2048);
    expect(new Uint8Array(entries[0]!.ttf)[0]).toBe(0xab);
  });

  it('loadCachedFontBinary returns the TTF when present', async () => {
    await persistFont(
      makeEntry({ family: 'Montserrat', weight: 700, italic: true, ttf: makeBuffer(512, 0xcd) }),
    );

    const buf = await loadCachedFontBinary('Montserrat', 700, true, 'google');
    expect(buf).not.toBeNull();
    expect(buf?.byteLength).toBe(512);
    expect(new Uint8Array(buf!)[0]).toBe(0xcd);
  });

  it('loadCachedFontBinary returns null when entry missing', async () => {
    const buf = await loadCachedFontBinary('MissingFont', 400, false, 'google');
    expect(buf).toBeNull();
  });

  it('loadCachedFonts returns empty array on cold DB', async () => {
    const entries = await loadCachedFonts();
    expect(entries).toEqual([]);
  });

  it('re-persisting same key updates in place + bumps lastUsed (no duplicate entry)', async () => {
    await persistFont(
      makeEntry({ family: 'Roboto', weight: 400, lastUsed: 1_000, ttf: makeBuffer(100) }),
    );
    await persistFont(
      makeEntry({ family: 'Roboto', weight: 400, lastUsed: 5_000, ttf: makeBuffer(200) }),
    );

    const entries = await loadCachedFonts();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.lastUsed).toBe(5_000);
    expect(entries[0]?.ttf.byteLength).toBe(200);
  });

  it('different (family, weight, italic) tuples are distinct entries', async () => {
    await persistFont(makeEntry({ family: 'Roboto', weight: 400 }));
    await persistFont(makeEntry({ family: 'Roboto', weight: 700 }));
    await persistFont(makeEntry({ family: 'Roboto', weight: 400, italic: true }));
    await persistFont(makeEntry({ family: 'Montserrat', weight: 400 }));

    const entries = await loadCachedFonts();
    expect(entries).toHaveLength(4);
  });

  it('persists and retrieves entries keyed by subsetTag', async () => {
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

    const all = await loadCachedFonts();
    const roboto = all.filter((e) => e.family === 'Roboto');
    expect(roboto).toHaveLength(2);

    const latin = await loadCachedFontBinary('Roboto', 400, false, 'google', 'latin');
    const cyrillic = await loadCachedFontBinary('Roboto', 400, false, 'google', 'cyrillic');
    expect(latin?.byteLength).toBe(8);
    expect(new Uint8Array(latin!)[0]).toBe(0x11);
    expect(cyrillic?.byteLength).toBe(16);
    expect(new Uint8Array(cyrillic!)[0]).toBe(0x22);
  });
});

describe('fontPersistence — LRU eviction (cache store)', () => {
  it('exactly 150 entries → no eviction', async () => {
    for (let i = 0; i < 150; i++) {
      await persistFont(
        makeEntry({ family: `Font${i}`, weight: 400, lastUsed: i, ttf: makeBuffer(1024) }),
      );
    }
    const entries = await loadCachedFonts();
    expect(entries).toHaveLength(150);
  });

  it('151st entry → oldest by lastUsed evicted, count back to 150', async () => {
    for (let i = 0; i < 150; i++) {
      await persistFont(
        makeEntry({ family: `Font${i}`, weight: 400, lastUsed: i, ttf: makeBuffer(1024) }),
      );
    }
    await persistFont(
      makeEntry({ family: 'Newcomer', weight: 400, lastUsed: 10_000, ttf: makeBuffer(1024) }),
    );

    const entries = await loadCachedFonts();
    expect(entries).toHaveLength(150);
    // Font0 was oldest (lastUsed = 0) → evicted.
    expect(entries.find((e) => e.family === 'Font0')).toBeUndefined();
    expect(entries.find((e) => e.family === 'Newcomer')).toBeDefined();
    expect(entries.find((e) => e.family === 'Font1')).toBeDefined();
  });

  it('size cap triggers eviction before entry-count cap', async () => {
    // 16 × 1MB = 16 MB > 15 MB cap, with only 16 entries (well under 150).
    // Eviction should fire on size and bring us back under 15 MB.
    const ONE_MB = 1024 * 1024;
    for (let i = 0; i < 16; i++) {
      await persistFont(
        makeEntry({ family: `Big${i}`, weight: 400, lastUsed: i, ttf: makeBuffer(ONE_MB) }),
      );
    }
    const entries = await loadCachedFonts();
    expect(entries.length).toBeLessThan(16);
    const totalBytes = entries.reduce((sum, e) => sum + e.ttf.byteLength, 0);
    expect(totalBytes).toBeLessThanOrEqual(15 * 1024 * 1024);
    // The oldest entry (Big0, lastUsed=0) should be the first to go.
    expect(entries.find((e) => e.family === 'Big0')).toBeUndefined();
  });

  it('LRU eviction respects lastUsed ordering, not insertion order', async () => {
    // Insert with high lastUsed values first, low values last — eviction
    // must pick by lastUsed, not by insertion timestamp.
    for (let i = 0; i < 150; i++) {
      await persistFont(
        makeEntry({
          family: `F${i}`,
          weight: 400,
          // Reverse lastUsed: F0 has highest, F149 has lowest.
          lastUsed: 1_000 - i,
          ttf: makeBuffer(1024),
        }),
      );
    }
    await persistFont(
      makeEntry({ family: 'New', weight: 400, lastUsed: 9_999, ttf: makeBuffer(1024) }),
    );

    const entries = await loadCachedFonts();
    expect(entries).toHaveLength(150);
    // F149 had lowest lastUsed → evicted.
    expect(entries.find((e) => e.family === 'F149')).toBeUndefined();
    expect(entries.find((e) => e.family === 'F0')).toBeDefined();
  });

  it('re-persist same key (counts as update) does NOT push above cap', async () => {
    for (let i = 0; i < 150; i++) {
      await persistFont(
        makeEntry({ family: `Font${i}`, weight: 400, lastUsed: i, ttf: makeBuffer(1024) }),
      );
    }
    // Update an existing entry — should remain 150 entries, no eviction.
    await persistFont(
      makeEntry({ family: 'Font0', weight: 400, lastUsed: 10_000, ttf: makeBuffer(2048) }),
    );

    const entries = await loadCachedFonts();
    expect(entries).toHaveLength(150);
    expect(entries.find((e) => e.family === 'Font0')?.ttf.byteLength).toBe(2048);
  });
});

describe('fontPersistence — touchFont', () => {
  it('bumps lastUsed on existing entry', async () => {
    await persistFont(
      makeEntry({ family: 'Roboto', weight: 400, lastUsed: 1_000, ttf: makeBuffer(512) }),
    );

    const before = Date.now();
    await touchFont('Roboto', 400, false, 'google');
    const after = Date.now();

    const entries = await loadCachedFonts();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.lastUsed).toBeGreaterThanOrEqual(before);
    expect(entries[0]?.lastUsed).toBeLessThanOrEqual(after);
    // TTF unchanged.
    expect(entries[0]?.ttf.byteLength).toBe(512);
  });

  it('touchFont on missing entry is a no-op (no throw)', async () => {
    await expect(touchFont('Ghost', 400, false, 'google')).resolves.toBeUndefined();
    const entries = await loadCachedFonts();
    expect(entries).toEqual([]);
  });

  it('touchFont with mismatched source is a no-op', async () => {
    await persistFont(makeEntry({ family: 'Roboto', weight: 400, source: 'google' }));
    // Touch the same tuple under 'upload' source — different store, missing entry.
    await touchFont('Roboto', 400, false, 'upload');
    // Original entry unchanged.
    const entries = await loadCachedFonts();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.source).toBe('google');
  });

  it('touching a hot entry preserves it through eviction', async () => {
    // Insert 150 fonts with increasing lastUsed, then touch the OLDEST one
    // before pushing a 151st. Without touch, Font0 would be evicted; with
    // touch, the touched entry survives.
    for (let i = 0; i < 150; i++) {
      await persistFont(
        makeEntry({ family: `Font${i}`, weight: 400, lastUsed: i, ttf: makeBuffer(1024) }),
      );
    }
    await touchFont('Font0', 400, false, 'google'); // now Font0 has lastUsed = now()
    await persistFont(
      makeEntry({ family: 'Newcomer', weight: 400, lastUsed: 100, ttf: makeBuffer(1024) }),
    );

    const entries = await loadCachedFonts();
    expect(entries).toHaveLength(150);
    // Font0 was just touched (lastUsed ≈ Date.now() >> 1), survives.
    expect(entries.find((e) => e.family === 'Font0')).toBeDefined();
    // Font1 had lastUsed=1 (oldest now) → evicted.
    expect(entries.find((e) => e.family === 'Font1')).toBeUndefined();
  });
});

describe('fontPersistence — userAssets store ("upload" source)', () => {
  it('upload entries persist to userAssets store and survive LRU on cache store', async () => {
    // Fill cache to 150, then insert way more google entries to force
    // eviction. The upload entry must survive throughout.
    await persistFont(
      makeEntry({ family: 'MyFont', weight: 400, source: 'upload', ttf: makeBuffer(1024) }),
    );
    for (let i = 0; i < 200; i++) {
      await persistFont(
        makeEntry({
          family: `Cached${i}`,
          weight: 400,
          source: 'google',
          lastUsed: i,
          ttf: makeBuffer(1024),
        }),
      );
    }

    const entries = await loadCachedFonts();
    const uploads = entries.filter((e) => e.source === 'upload');
    const cached = entries.filter((e) => e.source === 'google');
    expect(uploads).toHaveLength(1);
    expect(uploads[0]?.family).toBe('MyFont');
    expect(cached.length).toBeLessThanOrEqual(150);
  });

  it('upload entry with same (family, weight, italic) as a google entry coexists', async () => {
    await persistFont(makeEntry({ family: 'Roboto', weight: 400, source: 'google' }));
    await persistFont(makeEntry({ family: 'Roboto', weight: 400, source: 'upload' }));

    const entries = await loadCachedFonts();
    expect(entries).toHaveLength(2);
    expect(entries.find((e) => e.source === 'google')).toBeDefined();
    expect(entries.find((e) => e.source === 'upload')).toBeDefined();
  });

  it('loadCachedFontBinary routes by source', async () => {
    await persistFont(
      makeEntry({ family: 'Roboto', weight: 400, source: 'google', ttf: makeBuffer(100, 0x11) }),
    );
    await persistFont(
      makeEntry({ family: 'Roboto', weight: 400, source: 'upload', ttf: makeBuffer(200, 0x22) }),
    );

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
        makeEntry({ family: `Upload${i}`, weight: 400, source: 'upload', ttf: makeBuffer(1024) }),
      );
    }
    const entries = await loadCachedFonts();
    const uploads = entries.filter((e) => e.source === 'upload');
    expect(uploads).toHaveLength(200);
  });
});

describe('fontPersistence — IDB unavailable fallback', () => {
  it('loadCachedFonts returns empty array when indexedDB is missing', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const entries = await loadCachedFonts();
    expect(entries).toEqual([]);
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('loadCachedFontBinary returns null when indexedDB is missing', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const buf = await loadCachedFontBinary('X', 400, false, 'google');
    expect(buf).toBeNull();
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('persistFont swallows error when indexedDB is missing', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(persistFont(makeEntry({ family: 'X', weight: 400 }))).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('touchFont swallows error when indexedDB is missing', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(touchFont('X', 400, false, 'google')).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });
});
