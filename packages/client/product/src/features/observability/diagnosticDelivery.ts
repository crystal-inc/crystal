import type { SafeDiagnostic } from './redactDiagnostic';
import { createReconnectBackoff } from '@/shared/sync/retryBackoff';
import { parseRetryAfter } from '@/shared/sync/retryAfter';
import { withRequestDeadline } from '@/shared/sync/requestDeadline';

export type DiagnosticCollectionIdentity = {
  subjectId: string;
  generation: string;
  expiresAt: number;
};

type Entry = {
  key: string;
  endpoint: string;
  owner: string;
  event: SafeDiagnostic;
  bytes: number;
  queuedAt: number;
  state: 'pending' | 'quarantined';
  generation?: string;
};
type Totals = {
  count: number;
  bytes: number;
  dropped: number;
  expired: number;
  quarantined: number;
};
const EMPTY: Totals = {
  count: 0,
  bytes: 0,
  dropped: 0,
  expired: 0,
  quarantined: 0,
};
const RETENTION_MS = 30 * 86400000;

/** Owns durable, sanitized browser diagnostics. SDK RAM acceptance is never a supplier ACK. */
export function createDiagnosticDelivery(input: {
  dsn: string;
  databaseName?: string;
  reserve(
    kind: 'error',
    identity: string,
  ): Promise<{ allowed: boolean; expiresAt: number }>;
  fetch?: typeof fetch;
  online?: () => boolean;
  collectionAllowed?: () => boolean | Promise<boolean>;
  deliveryAllowed?: () => boolean;
}) {
  const dsn = new URL(input.dsn);
  const segments = dsn.pathname.split('/').filter(Boolean);
  const project = segments.pop();
  if (
    !project ||
    !/^[0-9]+$/.test(project) ||
    !dsn.username ||
    (dsn.protocol !== 'https:' &&
      !(
        dsn.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(dsn.hostname)
      ))
  )
    throw new Error('INVALID_DIAGNOSTIC_DSN');
  const endpoint = `${dsn.origin}/${segments.length ? segments.join('/') + '/' : ''}api/${project}/envelope/?sentry_key=${encodeURIComponent(dsn.username)}&sentry_version=7`;
  const db = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(
      input.databaseName ?? 'crystal-browser-diagnostics',
      2,
    );
    request.onupgradeneeded = () => {
      const database = request.result;
      const entries = database.objectStoreNames.contains('entries')
        ? request.transaction!.objectStore('entries')
        : database.createObjectStore('entries', { keyPath: 'key' });
      if (!entries.indexNames.contains('owner'))
        entries.createIndex('owner', ['endpoint', 'owner']);
      if (!entries.indexNames.contains('queuedAt'))
        entries.createIndex('queuedAt', 'queuedAt');
      if (!entries.indexNames.contains('ready'))
        entries.createIndex('ready', ['endpoint', 'owner', 'state']);
      if (!database.objectStoreNames.contains('meta'))
        database.createObjectStore('meta');
      const cursor = entries.openCursor();
      cursor.onsuccess = () => {
        const entry = cursor.result;
        if (entry) {
          if (!entry.value.state)
            entry.update({ ...entry.value, state: 'pending' });
          entry.continue();
        }
      };
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('DIAGNOSTIC_STORAGE_BLOCKED'));
  });
  void db.catch(() => {});
  let identity: string | null = null;
  let privacyGeneration: string | null = null;
  let collection: DiagnosticCollectionIdentity | null = null;
  let collectionEpoch = 0;
  let epoch = 0;
  let closed = false;
  let suspended = false;
  let inFlight: Promise<void> | undefined;
  let retry: (() => void) | undefined;
  let again = false;
  let configurationRejected = false;
  const writes = new Set<Promise<unknown>>(); // Canonical pending disk writes, drained on close.
  const backoff = createReconnectBackoff();
  let controller = new AbortController();
  const online = input.online ?? (() => navigator.onLine);
  async function transaction<T>(
    mode: IDBTransactionMode,
    run: (tx: IDBTransaction, done: (value: T) => void) => void,
  ): Promise<T> {
    const database = await db;
    return new Promise((resolve, reject) => {
      const tx = database.transaction(['entries', 'meta'], mode);
      let result: T;
      tx.oncomplete = () => resolve(result);
      tx.onerror = tx.onabort = () =>
        reject(tx.error ?? new Error('DIAGNOSTIC_STORAGE_FAILED'));
      try {
        run(tx, (value) => {
          result = value;
        });
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  }
  async function next(owner: string): Promise<Entry | undefined> {
    return transaction('readonly', (tx, done) => {
      const index = tx.objectStore('entries').index('ready');
      const own = index.get(IDBKeyRange.only([endpoint, owner, 'pending']));
      own.onsuccess = () => {
        done(
          own.result?.generation === privacyGeneration ? own.result : undefined,
        );
      };
    });
  }
  async function remove(
    entry: Entry,
    disposition: 'ack' | 'expired' | 'quarantined' = 'ack',
  ) {
    await transaction<void>('readwrite', (tx, done) => {
      const entries = tx.objectStore('entries');
      const meta = tx.objectStore('meta');
      const found = entries.get(entry.key);
      const counts = meta.get('totals');
      counts.onsuccess = () => {
        if (found.result) {
          const totals: Totals = { ...EMPTY, ...counts.result };
          if (disposition === 'quarantined') {
            if (found.result.state !== 'quarantined') {
              entries.put({ ...found.result, state: 'quarantined' });
              totals.quarantined++;
            }
          } else {
            entries.delete(entry.key);
            totals.count--;
            totals.bytes -= entry.bytes;
            if (found.result.state === 'quarantined') totals.quarantined--;
            if (disposition === 'expired') totals.expired++;
          }
          meta.put(totals, 'totals');
        }
        done();
      };
    });
  }
  function durablePolicy() {
    return transaction<string | null>('readonly', (tx, done) => {
      const request = tx.objectStore('meta').get(['policy', endpoint]);
      request.onsuccess = () => done(request.result ?? null);
    });
  }
  function flush(): Promise<void> {
    if (
      closed ||
      suspended ||
      input.deliveryAllowed?.() === false ||
      !privacyGeneration ||
      !identity ||
      !online() ||
      retry ||
      configurationRejected
    )
      return Promise.resolve();
    if (inFlight) {
      again = true;
      return inFlight;
    }
    let owner = identity;
    let generation = epoch;
    const current = () =>
      !closed &&
      !suspended &&
      identity === owner &&
      epoch === generation &&
      input.deliveryAllowed?.() !== false &&
      collection?.subjectId === owner &&
      collection.generation === privacyGeneration &&
      online();
    inFlight = (async () => {
      do {
        again = false;
        if (!identity || closed || !online()) break;
        owner = identity;
        generation = epoch;
        while (current()) {
          const entry = await next(owner);
          if (!entry || !current()) break;
          if (entry.queuedAt < Date.now() - RETENTION_MS) {
            await remove(entry, 'expired');
            continue;
          }
          if ((await durablePolicy()) !== privacyGeneration || !current())
            break;
          const response = await withRequestDeadline(
            controller.signal,
            async (signal) => {
              // Reserve every possible HTTP attempt conservatively; event_id itself remains immutable.
              const grant = await input.reserve(
                'error',
                `${entry.event.event_id}:${crypto.randomUUID()}`,
              );
              if (signal.aborted || !current()) return undefined;
              const durable = await durablePolicy();
              if (
                signal.aborted ||
                !current() ||
                durable !== privacyGeneration ||
                !grant.allowed ||
                grant.expiresAt <= Date.now()
              )
                return undefined;
              const payload = JSON.stringify(entry.event);
              const body =
                JSON.stringify({
                  event_id: entry.event.event_id,
                  dsn: input.dsn,
                }) +
                '\n' +
                JSON.stringify({
                  type: 'event',
                  length: new TextEncoder().encode(payload).byteLength,
                }) +
                '\n' +
                payload +
                '\n';
              const response = await (input.fetch ?? fetch)(endpoint, {
                method: 'POST',
                headers: { 'content-type': 'application/x-sentry-envelope' },
                body,
                signal,
                credentials: 'omit',
                redirect: 'error',
              });
              await response.body?.cancel();
              return response;
            },
          );
          if (!response) break;
          if ([400, 413, 422].includes(response.status)) {
            await remove(entry, 'quarantined');
            continue;
          }
          if ([401, 403, 404].includes(response.status)) {
            configurationRejected = true;
            return;
          }
          if (!response.ok)
            throw Object.assign(new Error('DIAGNOSTIC_DELIVERY_REFUSED'), {
              status: response.status,
              retryAfterMs:
                parseRetryAfter(
                  response.headers.get('retry-after'),
                  Date.now(),
                ) ?? 0,
            });
          if (!current()) break; // A lost acknowledgement is retried with the original error identity.
          await remove(entry);
          backoff.reset();
        }
      } while (again && !closed && identity && online());
    })()
      .catch((error: unknown) => {
        again = false;
        if (current()) {
          const delay =
            error &&
            typeof error === 'object' &&
            'retryAfterMs' in error &&
            typeof error.retryAfterMs === 'number'
              ? error.retryAfterMs
              : 0;
          retry = backoff.schedule(() => {
            retry = undefined;
            void flush();
          }, delay);
        }
      })
      .finally(() => {
        inFlight = undefined;
        if (again && !retry) void flush();
      });
    return inFlight;
  }
  async function purge() {
    await transaction<void>('readwrite', (tx, done) => {
      const entries = tx.objectStore('entries');
      const meta = tx.objectStore('meta');
      meta.put(collection?.generation ?? null, ['policy', endpoint]);
      const counts = meta.get('totals');
      const all = entries.openCursor();
      let count = 0,
        bytes = 0,
        quarantined = 0;
      all.onsuccess = () => {
        const cursor = all.result;
        if (cursor) {
          const value: Entry = cursor.value;
          if (
            value.endpoint === endpoint &&
            (!collection ||
              value.owner !== collection.subjectId ||
              value.generation !== collection.generation)
          ) {
            count++;
            bytes += value.bytes;
            if (value.state === 'quarantined') quarantined++;
            cursor.delete();
          }
          cursor.continue();
          return;
        }
        const totals: Totals = { ...EMPTY, ...counts.result };
        totals.count -= count;
        totals.bytes -= bytes;
        totals.quarantined -= quarantined;
        meta.put(totals, 'totals');
        done();
      };
    });
  }
  return {
    pause() {
      suspended = true;
      epoch++;
      retry?.();
      retry = undefined;
      controller.abort();
      controller = new AbortController();
    },
    resume() {
      suspended = false;
    },
    setGeneration(next: string | null) {
      if (next === privacyGeneration) return;
      privacyGeneration = next;
      epoch++;
      retry?.();
      retry = undefined;
      controller.abort();
      controller = new AbortController();
    },
    setIdentity(owner: string | null) {
      if (identity !== owner) {
        epoch++;
        identity = owner;
        controller.abort();
        controller = new AbortController();

        retry?.();
        retry = undefined;
      }
    },
    setCollectionIdentity(next: DiagnosticCollectionIdentity | null) {
      if (next && JSON.stringify(next) === JSON.stringify(collection)) return;
      const changed =
        next?.subjectId !== collection?.subjectId ||
        next?.generation !== collection?.generation;
      collection = next ? { ...next } : null;
      if (!changed && next) return;
      collectionEpoch++;
      epoch++;
      retry?.();
      retry = undefined;
      controller.abort();
      controller = new AbortController();
      const write = purge();
      writes.add(write);
      void write.finally(() => writes.delete(write)).catch(() => {});
    },
    capture(event: SafeDiagnostic, source = collection) {
      if (!source) return Promise.resolve();
      const stamp = { ...source };
      const captureEpoch = collectionEpoch;
      const generation = stamp.generation;
      const owner = stamp.subjectId;
      const current = () =>
        !closed &&
        captureEpoch === collectionEpoch &&
        collection?.subjectId === owner &&
        collection.generation === generation &&
        collection.expiresAt > Date.now() &&
        stamp.expiresAt > Date.now() &&
        event.user?.id === owner;
      if (!current()) return Promise.resolve();
      const entry: Entry = {
        key: JSON.stringify([endpoint, owner, event.event_id]),
        endpoint,
        owner,
        event,
        bytes: new TextEncoder().encode(JSON.stringify(event)).byteLength,
        queuedAt: Date.now(),
        state: 'pending',
        generation,
      };
      const write = (async () => {
        if (!(await (input.collectionAllowed?.() ?? true)) || !current())
          return;
        await transaction<void>('readwrite', (tx, done) => {
          const entries = tx.objectStore('entries');
          const meta = tx.objectStore('meta');
          const policy = meta.get(['policy', endpoint]);
          const counts = meta.get('totals');
          counts.onsuccess = () => {
            if (policy.result !== generation) return done();
            if (!current()) return done();
            const totals: Totals = { ...EMPTY, ...counts.result };
            const expired = entries
              .index('queuedAt')
              .openCursor(
                IDBKeyRange.upperBound(Date.now() - RETENTION_MS, true),
              );
            expired.onsuccess = () => {
              const cursor = expired.result;
              if (cursor) {
                const old: Entry = cursor.value;
                cursor.delete();
                totals.count--;
                totals.bytes -= old.bytes;
                totals.expired++;
                if (old.state === 'quarantined') totals.quarantined--;
                cursor.continue();
                return;
              }
              const existing = entries.get(entry.key);
              existing.onsuccess = () => {
                if (!current() || policy.result !== generation) return done();
                if (!existing.result) {
                  if (
                    entry.bytes > 32768 ||
                    totals.count >= 5000 ||
                    totals.bytes + entry.bytes > 32 * 1024 * 1024
                  )
                    totals.dropped++;
                  else {
                    entries.add(entry);
                    totals.count++;
                    totals.bytes += entry.bytes;
                  }
                }
                meta.put(totals, 'totals');
                done();
              };
            };
          };
        });
      })();
      writes.add(write);
      void write.finally(() => writes.delete(write)).catch(() => {});
      return write;
    },
    flush,
    settle: () => Promise.allSettled([...writes]),
    pending: () =>
      transaction<number>('readonly', (tx, done) => {
        const count = tx.objectStore('entries').count();
        count.onsuccess = () => done(count.result);
      }),
    health: () =>
      transaction<Totals>('readonly', (tx, done) => {
        const get = tx.objectStore('meta').get('totals');
        get.onsuccess = () => done({ ...EMPTY, ...get.result });
      }),
    async close() {
      closed = true;
      epoch++;
      retry?.();
      controller.abort();
      await Promise.allSettled([...writes]);
      await inFlight;
      (await db).close();
    },
  };
}
