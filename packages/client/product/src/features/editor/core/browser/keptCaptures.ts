import { createCacheScope } from '@repo/shared';
import type { BrowserCaptureResult } from '@/platform/BrowserHost';
import {
  capturedPayloadBytes,
  MAX_KEPT_CAPTURE_BYTES,
} from './capturedPayload';

/**
 * How long a kept capture answers a click. A fresh load is a moment of the page; after this
 * the page may have moved on (a sign-in, a cart, a feed), so the click captures again.
 */
export const KEPT_CAPTURE_TTL_MS = 60_000;
/** Captures kept per host, every tab together; the oldest goes first past it. */
export const MAX_KEPT_CAPTURES = 16;

/** One owner's share of the host's kept captures: a tab's pages, or its picks. Each call to
 * `keptCaptures` is a new owner. */
export interface KeptCaptures {
  /** The capture kept for `key`, while it is within `KEPT_CAPTURE_TTL_MS`. */
  get(key: string): BrowserCaptureResult | undefined;
  /**
   * Keeps a successful capture for `key`, evicting the host's oldest captures (anyone's) until
   * it fits. A capture heavier than the whole budget is not kept, and `false` says so.
   */
  set(key: string, result: BrowserCaptureResult & { ok: true }): boolean;
  /** Forgets the capture kept for `key`. */
  delete(key: string): void;
  /** Forgets everything this owner kept. */
  clear(): void;
}

interface Kept {
  readonly owner: number;
  readonly result: BrowserCaptureResult & { ok: true };
  readonly bytes: number;
  readonly expiry: ReturnType<typeof setTimeout>;
}

interface Store {
  readonly entries: Map<string, Kept>;
  nextOwner: number;
}

/**
 * The captures a host keeps for its tabs, under ONE budget.
 *
 * Cache contract — owner: the host object (a module-level `WeakMap` releases the store with the
 * host); validity: each entry lives `KEPT_CAPTURE_TTL_MS` from when it was kept, and its owner
 * drops it sooner on whatever makes it stale (`KeptCaptures.clear`); capacity:
 * `MAX_KEPT_CAPTURES` entries and `MAX_KEPT_CAPTURE_BYTES` (`capturedPayloadBytes`, the UTF-8
 * size of the layer tree) across every tab of the host, oldest evicted first.
 */
export function keptCaptures(host: object): KeptCaptures {
  let store = stores.get(host);
  if (!store) {
    store = {
      entries: createCacheScope().boundedMap<string, Kept>(MAX_KEPT_CAPTURES),
      nextOwner: 0,
    };
    stores.set(host, store);
  }
  const { entries } = store;
  const owner = store.nextOwner++;
  const prefix = `${owner}\n`;

  const remove = (key: string) => {
    const kept = entries.get(key);
    if (!kept) return;
    clearTimeout(kept.expiry);
    entries.delete(key);
  };

  return {
    get(key) {
      return entries.get(prefix + key)?.result;
    },
    set(key, result) {
      const full = prefix + key;
      remove(full);
      const bytes = capturedPayloadBytes(result);
      if (bytes > MAX_KEPT_CAPTURE_BYTES) return false;
      let total = bytes;
      for (const kept of entries.values()) total += kept.bytes;
      // Oldest first, until the new capture fits the count and the bytes. Evicting here, rather
      // than leaving it to the bounded map, keeps every eviction's timer cleared.
      for (const [oldest, kept] of entries) {
        if (entries.size < MAX_KEPT_CAPTURES && total <= MAX_KEPT_CAPTURE_BYTES)
          break;
        total -= kept.bytes;
        remove(oldest);
      }
      const kept: Kept = {
        owner,
        result,
        bytes,
        expiry: setTimeout(() => {
          if (entries.get(full) === kept) entries.delete(full);
        }, KEPT_CAPTURE_TTL_MS),
      };
      entries.set(full, kept);
      return true;
    },
    delete(key) {
      remove(prefix + key);
    },
    clear() {
      for (const [key, kept] of [...entries])
        if (kept.owner === owner) remove(key);
    },
  };
}

/** One store per host object, for as long as the host lives. */
const stores = new WeakMap<object, Store>();
