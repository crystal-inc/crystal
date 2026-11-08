import {
  COLLECTION_RECEIPT_TTL_MS,
  collectionOwnerMatches,
  collectionOnlyPolicy,
  parseCollectionReceipt,
  type CollectionReceipt,
  type CollectionReceiptState,
} from '@/features/analytics-privacy/collectionReceipt';
import type { AnalyticsPrivacyPolicy } from '@repo/api-contracts';
import {
  ProductAnalyticsEventSchema,
  MAX_ANALYTICS_EVENT_BYTES,
  type ProductAnalyticsEvent,
} from '@repo/api-contracts';

export interface AnalyticsHealth {
  records: number;
  bytes: number;
  dropped: number;
  expired: number;
  conflicts: number;
  quarantined: number;
  sourceDropped: number;
  sourceExpired: number;
}
const emptyHealth = (): AnalyticsHealth => ({
  records: 0,
  bytes: 0,
  dropped: 0,
  expired: 0,
  conflicts: 0,
  quarantined: 0,
  sourceDropped: 0,
  sourceExpired: 0,
});
interface Stored {
  sequence?: number;
  owner: string;
  event: ProductAnalyticsEvent;
  bytes: number;
  queuedAt: number;
  quarantined?: boolean;
}
export interface ConsentAuthority {
  accountGeneration: number;
  deviceGeneration: number;
  deviceId: string;
}
export interface ConsentFence {
  activatedAt: number;
  productAllowed: boolean;
  retired?: ConsentAuthority;
  epoch: string;
  authority: ConsentAuthority | null;
}
type AppendResult =
  | 'stored'
  | 'duplicate'
  | 'conflict'
  | 'capacity-reached'
  | 'denied';
const RETENTION_MS = 90 * 86400000;

/** Canonical pending facts; separate from project storage. Bounds apply to the whole installation. */
export class AnalyticsOutbox {
  private readonly database: Promise<IDBDatabase>;
  private closed = false;
  private readonly maxRecords: number;
  private readonly maxBytes: number;
  private readonly now: () => number;
  private readonly maxSourceRecords: number;
  private readonly maxSourceBytes: number;
  constructor(
    input: {
      name?: string;
      indexedDB?: IDBFactory;
      maxRecords?: number;
      maxBytes?: number;
      now?: () => number;
      maxSourceRecords?: number;
      maxSourceBytes?: number;
    } = {},
  ) {
    this.maxRecords = input.maxRecords ?? 100000;
    this.maxBytes = input.maxBytes ?? 128 * 1024 * 1024;
    this.now = input.now ?? Date.now;
    this.maxSourceRecords = input.maxSourceRecords ?? 100000;
    this.maxSourceBytes = input.maxSourceBytes ?? 32 * 1024 * 1024;
    this.database = new Promise((resolve, reject) => {
      const request = (input.indexedDB ?? globalThis.indexedDB).open(
        input.name ?? 'crystal-product-analytics',
        3,
      );
      const timer = setTimeout(
        () => reject(new Error('ANALYTICS_STORAGE_UNAVAILABLE')),
        5000,
      );
      request.onupgradeneeded = (upgrade) => {
        if (upgrade.oldVersion === 0) {
          const events = request.result.createObjectStore('events', {
            keyPath: 'sequence',
            autoIncrement: true,
          });
          events.createIndex('owner', 'owner');
          events.createIndex('identity', ['owner', 'event.eventId'], {
            unique: true,
          });
          request.result.createObjectStore('health');
          request.result.createObjectStore('identity');
        }
        if (upgrade.oldVersion < 2) {
          const sources = request.result.createObjectStore('sources', {
            keyPath: ['owner', 'eventId'],
          });
          sources.createIndex('createdAt', 'createdAt');
          sources.createIndex('owner', 'owner');
        }
        if (upgrade.oldVersion < 3)
          request
            .transaction!.objectStore('events')
            .createIndex('ownerQueuedAt', ['owner', 'queuedAt']);
      };
      request.onsuccess = () => {
        clearTimeout(timer);
        request.result.onversionchange = () => request.result.close();
        if (this.closed) request.result.close();
        resolve(request.result);
      };
      request.onerror = () => {
        clearTimeout(timer);
        reject(request.error);
      };
      request.onblocked = () => {
        clearTimeout(timer);
        reject(new Error('ANALYTICS_STORAGE_BLOCKED'));
      };
    });
    void this.database.catch(() => {});
  }

  private async transaction<T>(
    mode: IDBTransactionMode,
    run: (tx: IDBTransaction, done: (value: T) => void) => void,
  ): Promise<T> {
    if (this.closed) throw new Error('ANALYTICS_STORAGE_CLOSED');
    const db = await this.database;
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(
        ['events', 'health', 'identity', 'sources'],
        mode,
      );
      let result: T;
      tx.oncomplete = () => resolve(result);
      tx.onerror = () =>
        reject(tx.error ?? new Error('ANALYTICS_STORAGE_FAILED'));
      tx.onabort = () =>
        reject(tx.error ?? new Error('ANALYTICS_STORAGE_ABORTED'));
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

  /** Persist installation identity atomically across windows, never in a project backup. */
  privacyDeviceId(): Promise<string> {
    return this.identity('privacy-device');
  }
  installationId(): Promise<string> {
    return this.identity('installation');
  }
  private identity(key: string): Promise<string> {
    return this.transaction('readwrite', (tx, done) => {
      const store = tx.objectStore('identity');
      const get = store.get(key);
      get.onsuccess = () => {
        const value: string = get.result ?? crypto.randomUUID();
        store.put(value, key);
        done(value);
      };
    });
  }

  consent(owner: string): Promise<ConsentFence | null> {
    return this.transaction('readonly', (tx, done) => {
      const get = tx.objectStore('identity').get(['consent', owner]);
      get.onsuccess = () => done(get.result ?? null);
    });
  }

  cacheCollectionReceipt(
    owner: string,
    policy: AnalyticsPrivacyPolicy,
    deviceChoiceEpoch: string,
    fenceEpoch: string,
    verifiedAt: number,
  ): Promise<CollectionReceipt | null> {
    return this.transaction('readwrite', (tx, done) => {
      const meta = tx.objectStore('identity');
      const get = meta.get(['consent', owner]);
      const device = meta.get('privacy-device');
      device.onsuccess = () => {
        const fence: ConsentFence | undefined = get.result;
        if (
          !collectionOwnerMatches(owner, policy.accountId) ||
          !fence?.authority ||
          fence.epoch !== fenceEpoch ||
          device.result !== policy.deviceId ||
          fence.authority.accountGeneration !== policy.accountGeneration ||
          fence.authority.deviceGeneration !== policy.deviceGeneration ||
          fence.authority.deviceId !== policy.deviceId ||
          fence.productAllowed !== policy.purposes.product
        )
          return done(null);
        const receipt = parseCollectionReceipt({
          version: 1,
          owner,
          policy: collectionOnlyPolicy(policy),
          deviceChoiceEpoch,
          fenceEpoch,
          verifiedAt,
          expiresAt: verifiedAt + COLLECTION_RECEIPT_TTL_MS,
        });
        if (!receipt) return done(null);
        meta.put(receipt, ['collection-receipt', owner]);
        done(receipt);
      };
    });
  }
  readCollectionReceipt(
    owner: string,
    deviceChoiceEpoch: string,
    expectedFenceEpoch?: string,
  ): Promise<CollectionReceiptState> {
    return this.transaction('readonly', (tx, done) => {
      const meta = tx.objectStore('identity');
      const get = meta.get(['collection-receipt', owner]);
      const current = meta.get(['consent', owner]);
      const device = meta.get('privacy-device');
      device.onsuccess = () => {
        const receipt = parseCollectionReceipt(get.result);
        if (!receipt) return done({ status: 'missing' });
        const fence: ConsentFence | undefined = current.result;
        const policy = receipt.policy;
        if (
          !collectionOwnerMatches(owner, policy.accountId) ||
          receipt.owner !== owner ||
          receipt.deviceChoiceEpoch !== deviceChoiceEpoch ||
          device.result !== policy.deviceId ||
          !fence?.authority ||
          fence.epoch !== receipt.fenceEpoch ||
          (expectedFenceEpoch !== undefined &&
            expectedFenceEpoch !== fence.epoch) ||
          fence.authority.deviceId !== policy.deviceId ||
          fence.authority.accountGeneration !== policy.accountGeneration ||
          fence.authority.deviceGeneration !== policy.deviceGeneration ||
          fence.productAllowed !== policy.purposes.product
        )
          return done({ status: 'denied' });
        if (this.now() < receipt.verifiedAt || this.now() >= receipt.expiresAt)
          return done({ status: 'expired', receipt });
        done({ status: 'available', receipt, fence });
      };
    });
  }
  async collectionReceipt(
    owner: string,
    deviceChoiceEpoch: string,
    expectedFenceEpoch?: string,
  ): Promise<CollectionReceipt | null> {
    const result = await this.readCollectionReceipt(
      owner,
      deviceChoiceEpoch,
      expectedFenceEpoch,
    );
    return result.status === 'available' ? result.receipt : null;
  }
  /** Forget offline authority and invalidate peer writers; only a fresh verified response can reauthorize. */
  retireCollectionReceipt(owner: string): Promise<void> {
    return this.transaction('readwrite', (tx, done) => {
      const meta = tx.objectStore('identity');
      const get = meta.get(['consent', owner]);
      get.onsuccess = () => {
        meta.delete(['collection-receipt', owner]);
        if (get.result)
          meta.put({ ...get.result, epoch: crypto.randomUUID() }, [
            'consent',
            owner,
          ]);
        done();
      };
    });
  }

  /** CAS and purge share the append transaction's stores, including source receipts.
   * A stale tab cannot restore a generation after another tab has denied it. */
  transitionConsent(
    owner: string,
    expectedEpoch: string | null,
    authority: ConsentAuthority | null,
    productAllowed = authority !== null,
  ): Promise<ConsentFence | null> {
    return this.transaction('readwrite', (tx, done) => {
      const meta = tx.objectStore('identity');
      const get = meta.get(['consent', owner]);
      get.onsuccess = () => {
        const prior: ConsentFence | undefined = get.result;
        if (
          authority &&
          prior?.authority &&
          prior.authority.accountGeneration === authority.accountGeneration &&
          prior.authority.deviceGeneration === authority.deviceGeneration &&
          prior.authority.deviceId === authority.deviceId &&
          prior.productAllowed === productAllowed
        )
          return done(prior);
        if ((prior?.epoch ?? null) !== expectedEpoch) return done(null);
        const last = prior?.authority ?? prior?.retired;
        if (
          authority &&
          last &&
          (authority.accountGeneration < last.accountGeneration ||
            (authority.accountGeneration === last.accountGeneration &&
              authority.deviceGeneration < last.deviceGeneration) ||
            ((!prior?.authority ||
              (prior.productAllowed === false && productAllowed)) &&
              authority.accountGeneration === last.accountGeneration &&
              authority.deviceGeneration === last.deviceGeneration))
        )
          return done(null);
        const next: ConsentFence = {
          epoch: crypto.randomUUID(),
          authority,
          productAllowed,
          activatedAt: this.now(),
          ...(last ? { retired: last } : {}),
        };
        meta.put(next, ['consent', owner]);
        meta.delete(['collection-receipt', owner]);
        const health = tx.objectStore('health');
        const ownRequest = health.get(owner);
        const totalRequest = health.get('\u0000global');
        totalRequest.onsuccess = () => {
          const own: AnalyticsHealth = {
            ...emptyHealth(),
            ...ownRequest.result,
          };
          const total: AnalyticsHealth = {
            ...emptyHealth(),
            ...totalRequest.result,
          };
          const records = tx
            .objectStore('events')
            .index('owner')
            .openCursor(IDBKeyRange.only(owner));
          records.onsuccess = () => {
            const cursor = records.result;
            if (cursor) {
              total.records--;
              total.bytes -= cursor.value.bytes;
              cursor.delete();
              cursor.continue();
              return;
            }
            own.records = 0;
            own.bytes = 0;
            health.put(own, owner);
            health.put(total, '\u0000global');
            const totals = meta.get('sourceTotals');
            const sources = tx
              .objectStore('sources')
              .index('owner')
              .openCursor(IDBKeyRange.only(owner));
            let count = 0,
              bytes = 0;
            sources.onsuccess = () => {
              const source = sources.result;
              if (source) {
                count++;
                bytes += source.value.bytes;
                source.delete();
                source.continue();
                return;
              }
              const ledger = totals.result ?? { count: 0, bytes: 0 };
              ledger.count -= count;
              ledger.bytes -= bytes;
              meta.put(ledger, 'sourceTotals');
              done(next);
            };
          };
        };
      };
    });
  }

  private withConsent(
    tx: IDBTransaction,
    owner: string,
    epoch: string | undefined,
    denied: () => void,
    run: () => void,
  ) {
    if (epoch === undefined) return denied();
    const get = tx.objectStore('identity').get(['consent', owner]);
    get.onsuccess = () =>
      get.result?.epoch === epoch &&
      get.result.authority &&
      get.result.productAllowed
        ? run()
        : denied();
  }

  async append(
    owner: string,
    input: ProductAnalyticsEvent,
    epoch?: string,
  ): Promise<AppendResult> {
    const event = ProductAnalyticsEventSchema.parse(input);
    const bytes = new TextEncoder().encode(JSON.stringify(event)).byteLength;
    return this.transaction('readwrite', (tx, done) => {
      this.withConsent(
        tx,
        owner,
        epoch,
        () => done('denied'),
        () => {
          const events = tx.objectStore('events');
          const health = tx.objectStore('health');
          const get = events.index('identity').get([owner, event.eventId]);
          get.onsuccess = () => {
            const previous: Stored | undefined = get.result;
            const local = health.get(owner);
            const global = health.get('\u0000global');
            global.onsuccess = () => {
              const total: AnalyticsHealth = global.result ?? emptyHealth();
              const own: AnalyticsHealth = local.result ?? emptyHealth();
              if (previous) {
                if (JSON.stringify(previous.event) === JSON.stringify(event))
                  return done('duplicate');
                own.conflicts++;
                health.put(own, owner);
                return done('conflict');
              }
              if (
                bytes > MAX_ANALYTICS_EVENT_BYTES ||
                total.records >= this.maxRecords ||
                total.bytes + bytes > this.maxBytes
              ) {
                own.dropped++;
                total.dropped++;
                if (local.result) health.put(own, owner);
                health.put(total, '\u0000global');
                return done('capacity-reached');
              }
              events.add({
                owner,
                event,
                bytes,
                queuedAt: this.now(),
              } satisfies Stored);
              for (const state of [own, total]) {
                state.records++;
                state.bytes += bytes;
              }
              health.put(own, owner);
              health.put(total, '\u0000global');
              done('stored');
            };
          };
        },
      );
    });
  }

  /** Atomically preserve the first envelope for a replayable, account-owned source fact. */
  appendSource(
    owner: string,
    input: ProductAnalyticsEvent,
    sourceTime = false,
    epoch?: string,
  ): Promise<AppendResult> {
    const event = ProductAnalyticsEventSchema.parse(input);
    const fingerprint = JSON.stringify([event.actor, event.data]);
    const bytes = new TextEncoder().encode(JSON.stringify(event)).byteLength;
    const receipt = {
      owner,
      eventId: event.eventId,
      fingerprint,
      consent: event.consent,
      ...(sourceTime ? { sourceTime: event.occurredAt } : {}),
      createdAt: this.now(),
    };
    const receiptBytes = new TextEncoder().encode(
      JSON.stringify({ ...receipt, bytes: 999999999 }),
    ).byteLength;
    return this.transaction('readwrite', (tx, done) => {
      this.withConsent(
        tx,
        owner,
        epoch,
        () => done('denied'),
        () => {
          const sources = tx.objectStore('sources');
          const events = tx.objectStore('events');
          const health = tx.objectStore('health');
          const meta = tx.objectStore('identity');
          const totalsRequest = meta.get('sourceTotals');
          const all = sources
            .index('createdAt')
            .openCursor(
              IDBKeyRange.upperBound(this.now() - RETENTION_MS, true),
            );
          const expiredOwners = new Map<string, number>();
          let expired = 0,
            expiredBytes = 0;
          all.onsuccess = () => {
            const cursor = all.result;
            if (cursor) {
              const value = cursor.value;
              cursor.delete();
              expired++;
              expiredBytes += value.bytes;
              expiredOwners.set(
                value.owner,
                (expiredOwners.get(value.owner) ?? 0) + 1,
              );
              cursor.continue();
              return;
            }
            const ledger = totalsRequest.result ?? { count: 0, bytes: 0 };
            ledger.count -= expired;
            ledger.bytes -= expiredBytes;
            const keys = new Set([
              owner,
              '\u0000global',
              ...expiredOwners.keys(),
            ]);
            const states = new Map<string, AnalyticsHealth>();
            let remaining = keys.size;
            for (const key of keys) {
              const get = health.get(key);
              get.onsuccess = () => {
                states.set(key, { ...emptyHealth(), ...get.result });
                if (--remaining === 0) process();
              };
            }
            const process = () => {
              const own = states.get(owner)!;
              const total = states.get('\u0000global')!;
              for (const [key, amount] of expiredOwners)
                states.get(key)!.sourceExpired += amount;
              total.sourceExpired += expired;
              const finish = (result: AppendResult) => {
                for (const [key, state] of states) health.put(state, key);
                meta.put(ledger, 'sourceTotals');
                done(result);
              };
              const getPrevious = sources.get([owner, event.eventId]);
              getPrevious.onsuccess = () => {
                const previous:
                  | { fingerprint: string; sourceTime?: string }
                  | undefined = getPrevious.result;
                if (previous) {
                  if (
                    previous.fingerprint === fingerprint &&
                    (!sourceTime ||
                      !previous.sourceTime ||
                      previous.sourceTime === event.occurredAt)
                  )
                    return finish('duplicate');
                  own.conflicts++;
                  return finish('conflict');
                }
                const pending = events
                  .index('identity')
                  .get([owner, event.eventId]);
                pending.onsuccess = () => {
                  const existing: Stored | undefined = pending.result;
                  if (
                    existing &&
                    JSON.stringify([
                      existing.event.actor,
                      existing.event.data,
                    ]) !== fingerprint
                  ) {
                    own.conflicts++;
                    return finish('conflict');
                  }
                  if (
                    ledger.count >= this.maxSourceRecords ||
                    ledger.bytes + receiptBytes > this.maxSourceBytes
                  ) {
                    own.sourceDropped++;
                    total.sourceDropped++;
                    return finish('capacity-reached');
                  }
                  if (
                    !existing &&
                    (bytes > MAX_ANALYTICS_EVENT_BYTES ||
                      total.records >= this.maxRecords ||
                      total.bytes + bytes > this.maxBytes)
                  ) {
                    own.dropped++;
                    total.dropped++;
                    return finish('capacity-reached');
                  }
                  sources.add({ ...receipt, bytes: receiptBytes });
                  ledger.count++;
                  ledger.bytes += receiptBytes;
                  if (!existing) {
                    events.add({
                      owner,
                      event,
                      bytes,
                      queuedAt: this.now(),
                    } satisfies Stored);
                    for (const state of [own, total]) {
                      state.records++;
                      state.bytes += bytes;
                    }
                  }
                  finish(existing ? 'duplicate' : 'stored');
                };
              };
            };
          };
        },
      );
    });
  }

  readBatch(
    owner: string,
    limit = 20,
    includeQuarantined = false,
  ): Promise<ProductAnalyticsEvent[]> {
    return this.transaction('readonly', (tx, done) => {
      const result: ProductAnalyticsEvent[] = [];
      const request = tx
        .objectStore('events')
        .index('owner')
        .openCursor(IDBKeyRange.only(owner));
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor || result.length >= Math.min(20, Math.max(0, limit)))
          return done(result);
        const value: Stored = cursor.value;
        if (includeQuarantined || !value.quarantined) result.push(value.event);
        cursor.continue();
      };
    });
  }

  /** Earlier queues had no consent provenance and cannot be adopted on login. */
  purgeLegacy(): Promise<void> {
    return this.transaction('readwrite', (tx, done) => {
      const events = tx.objectStore('events');
      const sources = tx.objectStore('sources');
      const meta = tx.objectStore('identity');
      const health = tx.objectStore('health');
      const removed = new Map<string, { records: number; bytes: number }>();
      const sourceTotals = meta.get('sourceTotals');
      let sourceCount = 0,
        sourceBytes = 0;
      let pending = 2;
      const finish = () => {
        if (--pending) return;
        const ledger = sourceTotals.result ?? { count: 0, bytes: 0 };
        ledger.count -= sourceCount;
        ledger.bytes -= sourceBytes;
        meta.put(ledger, 'sourceTotals');
        let count = 0,
          bytes = 0;
        for (const [owner, loss] of removed) {
          count += loss.records;
          bytes += loss.bytes;
          const get = health.get(owner);
          get.onsuccess = () => {
            const state: AnalyticsHealth = { ...emptyHealth(), ...get.result };
            state.records -= loss.records;
            state.bytes -= loss.bytes;
            health.put(state, owner);
          };
        }
        const get = health.get('\u0000global');
        get.onsuccess = () => {
          const total: AnalyticsHealth = { ...emptyHealth(), ...get.result };
          total.records -= count;
          total.bytes -= bytes;
          health.put(total, '\u0000global');
          done();
        };
      };
      const queued = events.openCursor();
      queued.onsuccess = () => {
        const cursor = queued.result;
        if (!cursor) return finish();
        const value: Stored = cursor.value;
        if (!value.event.consent) {
          const loss = removed.get(value.owner) ?? { records: 0, bytes: 0 };
          loss.records++;
          loss.bytes += value.bytes;
          removed.set(value.owner, loss);
          cursor.delete();
        }
        cursor.continue();
      };
      const receipts = sources.openCursor();
      receipts.onsuccess = () => {
        const cursor = receipts.result;
        if (!cursor) return finish();
        if (!cursor.value.consent) {
          sourceCount++;
          sourceBytes += cursor.value.bytes;
          cursor.delete();
        }
        cursor.continue();
      };
    });
  }

  async pruneAll(): Promise<void> {
    const owners = await this.transaction<string[]>('readonly', (tx, done) => {
      const request = tx.objectStore('health').getAllKeys();
      request.onsuccess = () =>
        done(
          request.result.filter(
            (key): key is string =>
              typeof key === 'string' && key !== '\u0000global',
          ),
        );
    });
    for (const owner of owners) await this.prune(owner);
  }

  ack(owner: string, ids: readonly string[]): Promise<void> {
    return this.remove(owner, new Set(ids));
  }
  quarantine(owner: string, ids: readonly string[]): Promise<void> {
    return this.transaction('readwrite', (tx, done) => {
      const health = tx.objectStore('health');
      const get = health.get(owner);
      get.onsuccess = () => {
        const state: AnalyticsHealth = { ...emptyHealth(), ...get.result };
        const store = tx.objectStore('events');
        for (const id of new Set(ids)) {
          const request = store.index('identity').get([owner, id]);
          request.onsuccess = () => {
            const entry: Stored | undefined = request.result;
            if (entry && !entry.quarantined) {
              store.put({ ...entry, quarantined: true });
              state.quarantined++;
              health.put(state, owner);
            }
          };
        }
        done();
      };
    });
  }
  prune(owner: string): Promise<void> {
    return this.remove(owner, null);
  }
  clear(owner: string): Promise<void> {
    return this.remove(owner, null, true);
  }
  private remove(
    owner: string,
    ids: ReadonlySet<string> | null,
    all = false,
  ): Promise<void> {
    return this.transaction('readwrite', (tx, done) => {
      const health = tx.objectStore('health');
      const local = health.get(owner);
      const global = health.get('\u0000global');
      global.onsuccess = () => {
        const own: AnalyticsHealth = local.result ?? emptyHealth();
        const total: AnalyticsHealth = global.result ?? emptyHealth();
        const events = tx.objectStore('events');
        const removed = (entry: Stored) => {
          for (const state of [own, total]) {
            state.records--;
            state.bytes -= entry.bytes;
          }
          if (!all && !ids) {
            own.expired++;
            total.expired++;
          }
        };
        const finish = () => {
          if (owner.startsWith('journey:') && own.records === 0)
            health.delete(owner);
          else health.put(own, owner);
          health.put(total, '\u0000global');
          if (!all) return done();
          const meta = tx.objectStore('identity');
          const totals = meta.get('sourceTotals');
          const receipts = tx
            .objectStore('sources')
            .index('owner')
            .openCursor(IDBKeyRange.only(owner));
          let count = 0,
            bytes = 0;
          receipts.onsuccess = () => {
            const receipt = receipts.result;
            if (receipt) {
              count++;
              bytes += receipt.value.bytes;
              receipt.delete();
              receipt.continue();
            } else {
              const ledger = totals.result ?? { count: 0, bytes: 0 };
              ledger.count -= count;
              ledger.bytes -= bytes;
              meta.put(ledger, 'sourceTotals');
              done();
            }
          };
        };
        if (ids) {
          if (ids.size === 0) return finish();
          let remaining = ids.size;
          for (const id of ids) {
            const request = events.index('identity').get([owner, id]);
            request.onsuccess = () => {
              const entry: Stored | undefined = request.result;
              if (entry) {
                events.delete(entry.sequence!);
                removed(entry);
              }
              if (--remaining === 0) finish();
            };
          }
          return;
        }
        const request = all
          ? events.index('owner').openCursor(IDBKeyRange.only(owner))
          : events
              .index('ownerQueuedAt')
              .openCursor(
                IDBKeyRange.bound(
                  [owner],
                  [owner, this.now() - RETENTION_MS],
                  false,
                  true,
                ),
              );
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return finish();
          removed(cursor.value);
          cursor.delete();
          cursor.continue();
        };
      };
    });
  }

  health(owner: string): Promise<AnalyticsHealth> {
    return this.transaction('readonly', (tx, done) => {
      const store = tx.objectStore('health');
      const request = store.get(owner);
      request.onsuccess = () => {
        if (request.result)
          return done({ ...emptyHealth(), ...request.result });
        const global = store.get('\u0000global');
        global.onsuccess = () =>
          done({
            ...emptyHealth(),
            dropped: global.result?.dropped ?? 0,
            expired: global.result?.expired ?? 0,
          });
      };
    });
  }
  /** Only the current unassigned launch may be claimed; never rebind an account's backlog. */
  claimJourney(from: string, to: string): Promise<void> {
    if (!from.startsWith('journey:') || !to.startsWith('account:'))
      return Promise.reject(new Error('ANALYTICS_INVALID_CLAIM'));
    return this.transaction('readwrite', (tx, done) => {
      const health = tx.objectStore('health');
      const source = health.get(from);
      const target = health.get(to);
      target.onsuccess = () => {
        const own: AnalyticsHealth = source.result ?? emptyHealth();
        const next: AnalyticsHealth = target.result ?? emptyHealth();
        const request = tx
          .objectStore('events')
          .index('owner')
          .openCursor(IDBKeyRange.only(from));
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) {
            for (const key of [
              'records',
              'bytes',
              'dropped',
              'expired',
              'conflicts',
              'quarantined',
            ] as const) {
              next[key] = (next[key] ?? 0) + (own[key] ?? 0);
              own[key] = 0;
            }
            health.delete(from);
            health.put(next, to);
            return done();
          }
          cursor.update({ ...cursor.value, owner: to });
          cursor.continue();
        };
      };
    });
  }
  async close(): Promise<void> {
    this.closed = true;
    (await this.database).close();
  }
}
