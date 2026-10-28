import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemorySessionCarrier } from './_memorySessionCarrier';
import { createBrowserAuthSession } from '@/features/auth/authSession';
import {
  createCookieRefreshRecovery,
  runBearerRefresh,
  newRefreshAttempt,
} from '@/features/auth/refreshRecovery';

const api = 'https://api.example.test/auth';
const key = 'crystal:auth-refresh:https://api.example.test';
const storageDescriptor = Object.getOwnPropertyDescriptor(
  window,
  'localStorage',
)!;

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(window, 'localStorage', storageDescriptor);
  localStorage.clear();
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('browser cookie refresh recovery', () => {
  it('serializes independent owners of the same API origin and leaves other origins independent', async () => {
    const first = createCookieRefreshRecovery(api);
    const second = createCookieRefreshRecovery(
      'https://api.example.test/other-path',
    );
    const independent = createCookieRefreshRecovery(
      'https://other.example.test',
    );
    const entered = deferred();
    const release = deferred();
    const secondOperation = vi.fn(async () => second.attempt());
    let firstAttempt = '';
    const firstRun = first.run(async () => {
      firstAttempt = first.attempt();
      entered.resolve();
      await release.promise;
    });
    await entered.promise;
    const secondRun = second.run(secondOperation);
    try {
      await independent.run(async () => undefined);
      expect(secondOperation).not.toHaveBeenCalled();
      expect(localStorage.getItem(key)).toBe(firstAttempt);
    } finally {
      release.resolve();
    }
    await firstRun;
    await expect(secondRun).resolves.toBe(firstAttempt);
    expect(secondOperation).toHaveBeenCalledOnce();
  });

  it('retains only the unresolved nonce across owner recreation and releases a rejected operation lock', async () => {
    const first = createCookieRefreshRecovery(api);
    let attempt = '';
    await expect(
      first.run(async () => {
        attempt = first.attempt();
        throw new Error('response lost');
      }),
    ).rejects.toThrow('response lost');
    expect(localStorage.length).toBe(1);
    expect(localStorage.getItem(key)).toBe(attempt);
    const recreated = createCookieRefreshRecovery(api);
    expect(recreated.pending()).toBe(attempt);
    await recreated.run(async () => {
      expect(recreated.attempt()).toBe(attempt);
      recreated.complete(attempt);
    });
    expect(recreated.pending()).toBeNull();
  });

  it('clears only the attempt that still owns the pending entry', () => {
    const owner = createCookieRefreshRecovery(api);
    const oldAttempt = owner.attempt();
    const replacement = newRefreshAttempt();
    localStorage.setItem(key, replacement);
    owner.complete(oldAttempt);
    expect(owner.pending()).toBe(replacement);
    owner.complete(replacement);
    expect(owner.pending()).toBeNull();
  });

  it('preserves a valid pending nonce during storage preflight', async () => {
    const owner = createCookieRefreshRecovery(api);
    const attempt = owner.attempt();
    await owner.run(async () => expect(owner.pending()).toBe(attempt));
    expect(owner.pending()).toBe(attempt);
  });

  it('rejects unavailable Web Locks before performing an operation', async () => {
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: undefined,
    });
    const operation = vi.fn(async () => undefined);
    try {
      await expect(
        createCookieRefreshRecovery(api).run(operation),
      ).rejects.toThrow('AUTH_REFRESH_COORDINATION_UNAVAILABLE');
      expect(operation).not.toHaveBeenCalled();
      expect(localStorage.length).toBe(0);
    } finally {
      // Restore the shared setup's boundary for later tests in this environment.
      Object.defineProperty(navigator, 'locks', {
        configurable: true,
        value: originalLocks,
      });
    }
  });

  it.each(['getter', 'read', 'write', 'remove'] as const)(
    'rejects unavailable storage (%s) before performing an operation',
    async (failure) => {
      const operation = vi.fn(async () => undefined);
      if (failure === 'getter') {
        Object.defineProperty(window, 'localStorage', {
          configurable: true,
          get() {
            throw new Error('storage denied');
          },
        });
      } else {
        vi.spyOn(
          localStorage,
          failure === 'read'
            ? 'getItem'
            : failure === 'remove'
              ? 'removeItem'
              : 'setItem',
        ).mockImplementation(() => {
          throw new Error('storage denied');
        });
      }
      await expect(
        createCookieRefreshRecovery(api).run(operation),
      ).rejects.toThrow();
      expect(operation).not.toHaveBeenCalled();
    },
  );

  it('retains a pending nonce when storage becomes unwritable', async () => {
    const owner = createCookieRefreshRecovery(api);
    const pending = owner.attempt();
    const operation = vi.fn(async () => undefined);
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    await expect(owner.run(operation)).rejects.toThrow(
      'AUTH_REFRESH_STORAGE_UNAVAILABLE',
    );
    expect(operation).not.toHaveBeenCalled();
    expect(localStorage.getItem(key)).toBe(pending);
  });

  it.each([
    'malformed',
    JSON.stringify({ token: 'never-store-this' }),
    'A'.repeat(42) + 'B',
  ])(
    'refuses malformed persisted state before an operation without replacing it',
    async (malformed) => {
      localStorage.setItem(key, malformed);
      const operation = vi.fn(async () => undefined);
      await expect(
        createCookieRefreshRecovery(api).run(operation),
      ).rejects.toThrow('AUTH_REFRESH_RECOVERY_INVALID');
      expect(operation).not.toHaveBeenCalled();
      expect(localStorage.getItem(key)).toBe(malformed);
    },
  );
});

const originalLocks = navigator.locks;

it('publishes unavailable instead of hanging bootstrap when cookie coordination is unavailable', async () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'locks')!;
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: undefined,
  });
  const fetch = vi.fn();
  const session = createBrowserAuthSession({ baseUrl: api, fetch });
  try {
    await expect(session.bootstrap()).resolves.toBeUndefined();
    expect(session.getSnapshot()).toEqual({
      status: 'failed',
      error: 'AUTH_REFRESH_COORDINATION_UNAVAILABLE',
    });
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    session.invalidate();
    Object.defineProperty(navigator, 'locks', original);
  }
});

it('serializes native rotations across independent carrier wrappers for the same browser origin', async () => {
  const host = createMemorySessionCarrier('kept');
  const a = { ...host.carrier },
    b = { ...host.carrier };
  const entered = deferred(),
    release = deferred();
  const second = vi.fn(async () => 'second');
  const first = runBearerRefresh(api, a, async () => {
    entered.resolve();
    await release.promise;
    throw new Error('retired');
  });
  const rejected = expect(first).rejects.toThrow('retired');
  await entered.promise;
  const waiting = runBearerRefresh(api, b, second);
  try {
    await runBearerRefresh(
      'https://other.example.test',
      b,
      async () => undefined,
    );
    expect(second).not.toHaveBeenCalled();
  } finally {
    release.resolve();
  }
  await rejected;
  await expect(waiting).resolves.toBe('second');
  expect(second).toHaveBeenCalledOnce();
  expect(localStorage.length).toBe(0);
});
