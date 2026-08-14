import {
  setActiveAuthoredEditProjection,
  type GesturePresence,
  type KeyedPresence,
  type PresenceProvider,
} from '@repo/renderer';

const LOCAL_USER_ID = 'local';

/** Returns true if `key` matches `pattern` (trailing-`*` prefix wildcard). */
function matchesPattern(pattern: string, key: string): boolean {
  if (pattern.endsWith('*')) {
    return key.startsWith(pattern.slice(0, -1));
  }
  return key === pattern;
}

interface KeyedSubscriber {
  pattern: string;
  cb: (userId: string, key: string, value: unknown) => void;
}

class LocalPresenceProvider implements PresenceProvider {
  private localPresence: GesturePresence | null = null;
  private remotePresences: ReadonlyMap<number, GesturePresence> = new Map();
  private listeners = new Set<() => void>();

  // Keyed presence: userId → (key → value)
  private keyedData = new Map<string, Map<string, unknown>>();
  private keyedSubscribers = new Set<KeyedSubscriber>();

  getLocalPresence(): GesturePresence | null {
    return this.localPresence;
  }

  setLocalPresence(next: GesturePresence | null): void {
    this.localPresence = next;
    setActiveAuthoredEditProjection(this, next);
    this.notify();
  }

  getRemotePresences(): ReadonlyMap<number, GesturePresence> {
    return this.remotePresences;
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  setLocalKey<T>(key: string, value: T | null): void {
    this.writeAndNotify(key, value);
  }

  setSharedKey<T>(key: string, value: T | null): void {
    this.writeAndNotify(key, value);
  }

  getKeyedPresences(): ReadonlyMap<string, KeyedPresence> {
    const result = new Map<string, KeyedPresence>();
    for (const [userId, keys] of this.keyedData) {
      result.set(userId, Object.fromEntries(keys));
    }
    return result;
  }

  subscribeKeyed(
    pattern: string,
    cb: (userId: string, key: string, value: unknown) => void,
  ): () => void {
    const sub: KeyedSubscriber = { pattern, cb };
    this.keyedSubscribers.add(sub);
    return () => this.keyedSubscribers.delete(sub);
  }

  clearLocal(): void {
    const localKeys = [...(this.keyedData.get(LOCAL_USER_ID)?.keys() ?? [])];
    this.localPresence = null;
    setActiveAuthoredEditProjection(this, null);
    this.keyedData.delete(LOCAL_USER_ID);
    this.notify();
    for (const key of localKeys) {
      this.notifyKeyedSubscribers(LOCAL_USER_ID, key, null);
    }
  }

  private notifyKeyedSubscribers(
    userId: string,
    key: string,
    value: unknown,
  ): void {
    for (const sub of this.keyedSubscribers) {
      if (matchesPattern(sub.pattern, key)) {
        sub.cb(userId, key, value);
      }
    }
  }

  private writeAndNotify<T>(key: string, value: T | null): void {
    this.writeKey(LOCAL_USER_ID, key, value);
    this.notifyKeyedSubscribers(LOCAL_USER_ID, key, value);
  }

  private writeKey(userId: string, key: string, value: unknown): void {
    if (value === null) {
      this.keyedData.get(userId)?.delete(key);
    } else {
      let userMap = this.keyedData.get(userId);
      if (!userMap) {
        userMap = new Map();
        this.keyedData.set(userId, userMap);
      }
      userMap.set(key, value);
    }
  }

  private notify(): void {
    for (const cb of [...this.listeners]) cb();
  }
}

const localPresenceProvider = new LocalPresenceProvider();

export const presenceProvider: PresenceProvider = localPresenceProvider;

/** Clear product-owned transient presence without replacing the provider. */
export function clearLocalPresence(): void {
  localPresenceProvider.clearLocal();
}
