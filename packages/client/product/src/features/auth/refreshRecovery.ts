import type { SessionCarrier } from '@/platform';
import { isAuthRefreshAttempt } from '@repo/api-contracts';
import { base64Url } from './pkce';

export function newRefreshAttempt(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export type KeptRefresh = Readonly<{ token: string; attemptId?: string }>;

const MAX_REFRESH_TOKEN_LENGTH = 8192;

function isRefreshToken(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_REFRESH_TOKEN_LENGTH
  );
}

function invalidRecovery(): never {
  throw new Error('AUTH_REFRESH_RECOVERY_INVALID');
}

/** One atomic host entry keeps both the credential and its unresolved operation across restart. */
export function readKeptRefresh(value: string): KeptRefresh {
  if (!value.trimStart().startsWith('{')) {
    if (!isRefreshToken(value)) invalidRecovery();
    return { token: value };
  }
  // JSON escaping can expand each credential character to six bytes.
  if (value.length > MAX_REFRESH_TOKEN_LENGTH * 6 + 128) invalidRecovery();
  let entry: unknown;
  try {
    entry = JSON.parse(value);
  } catch {
    invalidRecovery();
  }
  if (
    !entry ||
    typeof entry !== 'object' ||
    !('token' in entry) ||
    !isRefreshToken(entry.token) ||
    !('attemptId' in entry) ||
    !isAuthRefreshAttempt(entry.attemptId) ||
    Object.keys(entry).length !== 2
  )
    invalidRecovery();
  return { token: entry.token, attemptId: entry.attemptId };
}

export function keepRefreshAttempt(token: string, attemptId: string): string {
  if (!isRefreshToken(token) || !isAuthRefreshAttempt(attemptId))
    invalidRecovery();
  return JSON.stringify({ token, attemptId });
}

export interface CookieRefreshRecovery {
  run<T>(operation: () => Promise<T>): Promise<T>;
  pending(): string | null;
  attempt(): string;
  complete(attemptId: string): void;
}

/** Browser tabs share cookies, so the lock and persisted operation must share that same scope. */
export function createCookieRefreshRecovery(
  baseUrl: string,
): CookieRefreshRecovery {
  const key = `crystal:auth-refresh:${new URL(baseUrl).origin}`;
  // Non-browser callers can supply their own I/O without browser persistence/coordination.
  let memory: string | null = null;
  let running: Promise<unknown> = Promise.resolve();
  const browser = typeof window !== 'undefined';
  const storageAccess = <T>(operation: (storage: Storage) => T): T => {
    try {
      return operation(window.localStorage);
    } catch {
      throw new Error('AUTH_REFRESH_STORAGE_UNAVAILABLE');
    }
  };
  const read = () =>
    browser ? storageAccess((storage) => storage.getItem(key)) : memory;
  const write = (value: string | null) => {
    if (!browser) {
      memory = value;
      return;
    }
    storageAccess((storage) => {
      if (value === null) storage.removeItem(key);
      else storage.setItem(key, value);
    });
  };
  const pending = () => {
    const value = read();
    if (value !== null && !isAuthRefreshAttempt(value))
      throw new Error('AUTH_REFRESH_RECOVERY_INVALID');
    return value;
  };
  return {
    async run<T>(operation: () => Promise<T>): Promise<T> {
      if (browser) {
        // No best-effort localStorage spinlock: it cannot exclude another browser tab.
        const locks = window.navigator.locks;
        if (!locks || typeof locks.request !== 'function')
          throw new Error('AUTH_REFRESH_COORDINATION_UNAVAILABLE');
        return locks.request(key, async () => {
          // Validate persistence before any network work. Rewriting an existing
          // nonce leaves it intact; an empty entry is probed and restored while
          // this origin's exclusive lock is held.
          const existing = pending();
          const probe = existing ?? newRefreshAttempt();
          write(probe);
          if (existing === null && pending() === probe) write(null);
          return operation();
        });
      }
      const next = running.then(operation);
      running = next.catch(() => undefined);
      return next;
    },
    pending,
    attempt() {
      const existing = pending();
      if (existing) return existing;
      const attemptId = newRefreshAttempt();
      write(attemptId);
      return attemptId;
    },
    complete(attemptId) {
      if (pending() === attemptId) write(null);
    },
  };
}

// In-flight ownership for non-browser hosts. Entries leave on settlement; the
// carrier itself identifies their shared credential scope and is weakly held.
const activeBearerRefreshes = new WeakMap<object, Promise<unknown>>();

/** Serialize the entire rotation, including HTTP and durable replacement.
 * Browser locks coordinate every window/realm using the native app's origin;
 * host CAS additionally protects the shared credential against stale writes. */
export async function runBearerRefresh<T>(
  baseUrl: string,
  carrier: Extract<SessionCarrier, { kind: 'bearer' }>,
  operation: () => Promise<T>,
): Promise<T> {
  if (typeof window !== 'undefined') {
    const locks = window.navigator.locks;
    if (!locks || typeof locks.request !== 'function')
      throw new Error('AUTH_REFRESH_COORDINATION_UNAVAILABLE');
    return locks.request(
      `crystal:auth-refresh:${new URL(baseUrl).origin}:bearer`,
      operation,
    );
  }
  const previous = activeBearerRefreshes.get(carrier) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(operation);
  activeBearerRefreshes.set(carrier, next);
  try {
    return await next;
  } finally {
    if (activeBearerRefreshes.get(carrier) === next)
      activeBearerRefreshes.delete(carrier);
  }
}
