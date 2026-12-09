/**
 * fontPersistence — client-side IndexedDB cache of font TTF binaries.
 *
 * Today: Google Fonts CDN binaries land in the `cache` store with LRU
 * eviction (cap 150 entries / ~15 MB) so the second-and-subsequent uses of
 * a non-bundled font ('Roboto', 'Montserrat', …) skip the network entirely.
 *
 * Tomorrow: user-uploaded TTFs land in `userAssets`, which NEVER evicts —
 * the user's own assets must survive forever per device. The API is typed
 * with `source: 'google' | 'upload'` from day one so when the upload
 * feature ships, callers swap one literal and the storage path lights up
 * without API change.
 *
 * Failure mode: IndexedDB is unavailable in Safari private browsing and a
 * handful of misconfigured environments. Every public function in this
 * module degrades gracefully — `loadCachedFonts()` returns `[]`,
 * `loadCachedFontBinary()` returns `null`, `persistFont()` / `touchFont()`
 * swallow the error and warn. The caller's font-loading path is never
 * blocked by a persistence problem.
 */

const DB_NAME = 'crystal-fonts';
const DB_VERSION = 1;

const STORE_CACHE = 'cache';
const STORE_USER_ASSETS = 'userAssets';

const LAST_USED_INDEX = 'lastUsed';

/**
 * Hard caps for the `cache` store. `userAssets` is unbounded — if a future
 * upload flow pushes past the browser's quota, the storage error surfaces
 * to that flow's UI (which doesn't exist yet — TODO when upload lands).
 */
const MAX_CACHE_ENTRIES = 150;
const MAX_CACHE_BYTES = 15 * 1024 * 1024; // ~15 MB

/**
 * `'google'` → entries fetched from the Google Fonts CDN. Eligible for LRU
 * eviction once the `cache` store is full. `'upload'` → entries the user
 * uploaded themselves (future feature). Stored in a separate object store
 * (`userAssets`) that NEVER participates in eviction.
 *
 * The composite key includes `source` so an uploaded `Roboto.ttf` and a
 * cached Google Roboto coexist without collision.
 */
type FontSource = 'google' | 'upload';

export interface CachedFontEntry {
  family: string;
  weight: number;
  italic: boolean;
  ttf: ArrayBuffer;
  /** Wall-clock ms since epoch. Updated on persist + on touch. Used for LRU. */
  lastUsed: number;
  /** Routes the entry to the right object store. 'upload' bypasses LRU. */
  source: FontSource;
  /**
   * Subset label the binary covers (e.g. `'latin'`, `'cyrillic'`, `'greek-ext'`).
   * Multi-subset fonts (Google Fonts CSS API / fontsource API) persist one
   * entry per fetched subset so warm-cache restarts skip the network for
   * every script the user already has. Undefined for single-binary fonts
   * (variable-axis bundles, uploads, anything without per-subset URLs).
   */
  subsetTag?: string;
  /**
   * Variation-axis values stamped on the registered font (e.g.
   * `{ wght: 500 }`). Persisted alongside the binary so a warm-cache
   * registration can pass them through to `registerFont` — without this
   * round-trip, a variable font cached for one weight would re-register
   * without axes and the renderer would fall back to the font's default
   * weight (typically 400) on every cold start. Undefined for static
   * single-weight binaries.
   */
  axes?: Readonly<Record<string, number>>;
}

interface StoredFontRecord {
  key: string;
  family: string;
  weight: number;
  italic: boolean;
  ttf: ArrayBuffer;
  lastUsed: number;
  source: FontSource;
  subsetTag?: string;
  axes?: Readonly<Record<string, number>>;
}

function keyOf(
  source: FontSource,
  family: string,
  weight: number,
  italic: boolean,
  subsetTag?: string,
): string {
  return `${source}|${family}|${weight}|${italic ? 'italic' : 'normal'}|${subsetTag ?? ''}`;
}

function storeNameFor(source: FontSource): string {
  return source === 'google' ? STORE_CACHE : STORE_USER_ASSETS;
}

function recordToEntry(record: StoredFontRecord): CachedFontEntry {
  return {
    family: record.family,
    weight: record.weight,
    italic: record.italic,
    ttf: record.ttf,
    lastUsed: record.lastUsed,
    source: record.source,
    subsetTag: record.subsetTag,
    axes: record.axes,
  };
}

/**
 * Resolve the global `indexedDB` reference at call time (not module load),
 * so tests that install fake-indexeddb/auto AFTER this module is imported
 * still pick the fake up. Returns null when IDB isn't available at all.
 */
function getIndexedDB(): IDBFactory | null {
  const idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  return idb ?? null;
}

/**
 * Wrap an IDBRequest in a Promise. The DOM API is event-based; everything
 * in this module is async, so this adapter keeps the call sites readable.
 */
function awaitRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('IDB request failed'));
  });
}

function awaitTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IDB transaction aborted'));
  });
}

/**
 * Open (or create on first use) the canonical font cache DB. This
 * pre-production schema starts directly at version 1 with subset-tagged
 * keys and both final stores; there is no earlier internal shape to convert.
 *
 * The promise rejects when IDB itself fails to open (corrupt DB, quota
 * blown, browser refusing to open). Callers wrap in try/catch and degrade.
 */
function openDb(): Promise<IDBDatabase> {
  const idb = getIndexedDB();
  if (!idb) return Promise.reject(new Error('IndexedDB unavailable'));
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = idb.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      const store = db.createObjectStore(STORE_CACHE, { keyPath: 'key' });
      // LRU eviction reads entries in ascending lastUsed order — index is
      // mandatory for cache, redundant for userAssets (no eviction there).
      store.createIndex(LAST_USED_INDEX, 'lastUsed', { unique: false });
      db.createObjectStore(STORE_USER_ASSETS, { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('IDB open failed'));
    // `blocked` fires when an older-version connection is still open in
    // another tab — surface as an error so the caller knows to degrade
    // rather than hang. In practice the same tab is the only writer.
    request.onblocked = () =>
      reject(new Error('IDB open blocked by another connection'));
  });
}

/**
 * Load cached font entries across BOTH stores. Without a selection, enumerate
 * the whole catalog, including deferred subsets. With requested tuples, read
 * only their canonical `latin` and single-binary entries by primary key; other
 * subsets stay on disk until the lazy subset loader needs them.
 *
 * Order: cache entries first, userAssets second. Preserve this ordering for
 * the bootstrap's existing same-tuple source preference.
 *
 * IDB unavailable or a read failure → returns `[]`.
 */
export async function loadCachedFonts(
  required?: readonly Pick<CachedFontEntry, 'family' | 'weight' | 'italic'>[],
): Promise<readonly CachedFontEntry[]> {
  if (required?.length === 0) return [];
  let db: IDBDatabase;
  try {
    db = await openDb();
  } catch (err) {
    console.warn('[fontPersistence] loadCachedFonts: IDB unavailable', err);
    return [];
  }
  try {
    const tx = db.transaction([STORE_CACHE, STORE_USER_ASSETS], 'readonly');
    if (required !== undefined) {
      const reads: Promise<StoredFontRecord | undefined>[] = [];
      for (const source of ['google', 'upload'] as const) {
        const store = tx.objectStore(storeNameFor(source));
        const keys = new Set<string>();
        for (const font of required) {
          for (const subsetTag of ['latin', undefined]) {
            keys.add(
              keyOf(source, font.family, font.weight, font.italic, subsetTag),
            );
          }
        }
        // Queue every read before awaiting: an IDB transaction may close
        // once its current requests drain and control returns to the browser.
        for (const key of keys) {
          reads.push(
            awaitRequest(
              store.get(key) as IDBRequest<StoredFontRecord | undefined>,
            ),
          );
        }
      }
      const records = await Promise.all(reads);
      return records.flatMap((record) =>
        record ? [recordToEntry(record)] : [],
      );
    }
    const cacheReq = tx.objectStore(STORE_CACHE).getAll() as IDBRequest<
      StoredFontRecord[]
    >;
    const userReq = tx.objectStore(STORE_USER_ASSETS).getAll() as IDBRequest<
      StoredFontRecord[]
    >;
    const [cache, user] = await Promise.all([
      awaitRequest(cacheReq),
      awaitRequest(userReq),
    ]);
    return [...cache.map(recordToEntry), ...user.map(recordToEntry)];
  } catch (err) {
    console.warn('[fontPersistence] loadCachedFonts: read failed', err);
    return [];
  } finally {
    db.close();
  }
}

/**
 * Fast path for the picker: load one binary by tuple + source when the
 * caller already knows the metadata. Skips the full enumeration in
 * `loadCachedFonts` so it stays cheap on the click-into-picker hot path.
 *
 * Returns null when:
 *   - IDB unavailable
 *   - The entry doesn't exist
 *   - The read fails for any other reason (caller falls back to a fresh fetch)
 */
export async function loadCachedFontBinary(
  family: string,
  weight: number,
  italic: boolean,
  source: FontSource,
  subsetTag?: string,
): Promise<ArrayBuffer | null> {
  let db: IDBDatabase;
  try {
    db = await openDb();
  } catch (err) {
    console.warn(
      '[fontPersistence] loadCachedFontBinary: IDB unavailable',
      err,
    );
    return null;
  }
  try {
    const storeName = storeNameFor(source);
    const tx = db.transaction(storeName, 'readonly');
    const req = tx
      .objectStore(storeName)
      .get(keyOf(source, family, weight, italic, subsetTag)) as IDBRequest<
      StoredFontRecord | undefined
    >;
    const record = await awaitRequest(req);
    return record?.ttf ?? null;
  } catch (err) {
    console.warn('[fontPersistence] loadCachedFontBinary: read failed', err);
    return null;
  } finally {
    db.close();
  }
}

/**
 * Persist a font binary. Dispatches by `entry.source`:
 *
 *   - `'google'` → `cache` store. After the write, runs LRU eviction:
 *     while the store has > 150 entries OR > ~15 MB of binary bytes, deletes
 *     the oldest entry by `lastUsed`. Re-persisting an existing key updates
 *     the record in place and bumps `lastUsed` — it does NOT count as a
 *     new entry, so a hot font naturally avoids eviction without special
 *     casing.
 *
 *   - `'upload'` → `userAssets` store. No eviction. The user's own asset
 *     library must survive forever. If the browser hits its quota on
 *     write, IDB throws and we surface to the caller's warn-log; the
 *     upload UI (not yet built) is expected to handle the user-facing
 *     error.
 *
 * Fire-and-forget from font-loading callers — any failure here MUST NOT
 * break the in-progress font registration. The function returns a Promise
 * for tests + future telemetry, but production call sites ignore it.
 */
export async function persistFont(entry: CachedFontEntry): Promise<void> {
  let db: IDBDatabase;
  try {
    db = await openDb();
  } catch (err) {
    console.warn('[fontPersistence] persistFont: IDB unavailable', err);
    return;
  }
  try {
    const storeName = storeNameFor(entry.source);
    const tx = db.transaction(storeName, 'readwrite');
    const record: StoredFontRecord = {
      key: keyOf(
        entry.source,
        entry.family,
        entry.weight,
        entry.italic,
        entry.subsetTag,
      ),
      family: entry.family,
      weight: entry.weight,
      italic: entry.italic,
      ttf: entry.ttf,
      lastUsed: entry.lastUsed,
      source: entry.source,
      subsetTag: entry.subsetTag,
      axes: entry.axes,
    };
    tx.objectStore(storeName).put(record);
    await awaitTransaction(tx);

    if (entry.source === 'google') {
      await evictIfNeeded(db);
    }
  } catch (err) {
    console.warn('[fontPersistence] persistFont: write failed', err);
  } finally {
    db.close();
  }
}

/**
 * Bump `lastUsed` on an existing entry without rewriting the TTF. Called
 * on every successful `registerFont` for a cached font so a font that's
 * actively used (even if it was already in cache) keeps moving up the LRU
 * queue. Without this, a font used every day would still age out if 150
 * NEW fonts came through in the meantime.
 *
 * No-op when the entry doesn't exist — touching a missing key is benign
 * (the caller's fresh-fetch path will land it via `persistFont`).
 */
export async function touchFont(
  family: string,
  weight: number,
  italic: boolean,
  source: FontSource,
  subsetTag?: string,
): Promise<void> {
  let db: IDBDatabase;
  try {
    db = await openDb();
  } catch (err) {
    console.warn('[fontPersistence] touchFont: IDB unavailable', err);
    return;
  }
  try {
    const storeName = storeNameFor(source);
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const key = keyOf(source, family, weight, italic, subsetTag);
    const existing = await awaitRequest(
      store.get(key) as IDBRequest<StoredFontRecord | undefined>,
    );
    if (!existing) {
      tx.abort();
      return;
    }
    existing.lastUsed = Date.now();
    store.put(existing);
    await awaitTransaction(tx);
  } catch (err) {
    // Aborted transactions surface here as DOMExceptions — that's the
    // "missing entry, no-op" path above; only warn for actually-unexpected
    // failures.
    if (!isAbortError(err)) {
      console.warn('[fontPersistence] touchFont: write failed', err);
    }
  } finally {
    db.close();
  }
}

function isAbortError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name: unknown }).name === 'AbortError'
  );
}

/**
 * Walk the `cache` store and delete LRU entries until both caps are satisfied
 * (≤ 150 entries AND ≤ ~15 MB binary bytes). Runs inside its own readwrite
 * transaction so concurrent writes don't interleave with the eviction sweep.
 *
 * The two-pass approach (count + size first, then evict) reads the whole
 * cache twice per write — that's fine at this scale (150 entries × 100 KB
 * average = quick scan; happens after a font fetch which is the slow op).
 * If we ever cache thousands of entries, switch to incremental size tracking
 * in a separate `meta` row.
 */
async function evictIfNeeded(db: IDBDatabase): Promise<void> {
  const tx = db.transaction(STORE_CACHE, 'readwrite');
  const store = tx.objectStore(STORE_CACHE);

  const all = await awaitRequest(
    store.getAll() as IDBRequest<StoredFontRecord[]>,
  );
  let totalBytes = 0;
  for (const record of all) totalBytes += record.ttf.byteLength;

  if (all.length <= MAX_CACHE_ENTRIES && totalBytes <= MAX_CACHE_BYTES) {
    // Within both caps — nothing to evict. Let the transaction close.
    await awaitTransaction(tx);
    return;
  }

  // Evict oldest-first via the lastUsed index cursor. We delete by key path
  // (not by cursor.delete) inside the same transaction — `cursor.delete()`
  // works in real browsers but fake-indexeddb has the same behavior and
  // either is fine.
  const index = store.index(LAST_USED_INDEX);
  let entries = all.length;
  let bytes = totalBytes;

  await new Promise<void>((resolve, reject) => {
    const cursorReq = index.openCursor();
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) {
        // Cursor exhausted (defensive — caps should have been satisfied first).
        resolve();
        return;
      }
      if (entries <= MAX_CACHE_ENTRIES && bytes <= MAX_CACHE_BYTES) {
        resolve();
        return;
      }
      const record = cursor.value as StoredFontRecord;
      bytes -= record.ttf.byteLength;
      entries -= 1;
      cursor.delete();
      cursor.continue();
    };
    cursorReq.onerror = () =>
      reject(cursorReq.error ?? new Error('IDB cursor failed'));
  });

  await awaitTransaction(tx);
}

// ---------- testing helpers (not exported from package barrel) ----------

/**
 * Drop the entire database. Used by tests to start each case from a clean
 * state without relying on `vi.resetModules()` to reinitialise fake-indexeddb.
 */
export async function _clearAllForTests(): Promise<void> {
  const idb = getIndexedDB();
  if (!idb) return;
  await new Promise<void>((resolve) => {
    const req = idb.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}
