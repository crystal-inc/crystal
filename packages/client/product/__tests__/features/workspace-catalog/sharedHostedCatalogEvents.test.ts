import { expect, it, vi } from 'vitest';
import { EventPublisher } from '@orpc/client';
import type { ResourceCatalogEvent } from '@repo/api-contracts';
import type { BrowserAuthSnapshot } from '@/features/auth/authSession';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import { subscribeSharedHostedCatalogEvents } from '@/features/workspace-catalog/sharedHostedCatalogEvents';
import type { HostedCatalogScope } from '@/features/workspace-catalog/hostedCatalogTransport';

const flush = async () => {
  for (let i = 0; i < 16; i++) await Promise.resolve();
};
const event: ResourceCatalogEvent = {
  seq: 1,
  kind: 'access-changed',
  resource: { kind: 'workspace', id: 'file' },
};
function fixture() {
  const original = signedInProductAuth().session;
  let snapshot: BrowserAuthSnapshot = original.getSnapshot();
  const listeners = new Set<() => void>();
  const session = {
    ...original,
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const publisher = new EventPublisher<{ changes: ResourceCatalogEvent }>();
  const scopes: HostedCatalogScope[] = [];
  const signals: AbortSignal[] = [];
  const open = vi.fn((scope: HostedCatalogScope) => {
    scopes.push(scope);
    return async (_since: number, signal: AbortSignal) => {
      signals.push(signal);
      return publisher.subscribe('changes', { signal });
    };
  });
  const input = { baseUrl: 'https://api.test', session };
  return {
    input,
    open,
    publisher,
    scopes,
    signals,
    listeners,
    switchTo(next: BrowserAuthSnapshot) {
      snapshot = next;
      for (const listener of [...listeners]) listener();
    },
    original: snapshot,
  };
}

it('shares only the exact actor capture and releases one caller without retiring others', async () => {
  const f = fixture();
  const first = new AbortController(),
    second = new AbortController();
  const a = vi.fn(),
    b = vi.fn();
  const stopA = subscribeSharedHostedCatalogEvents(
    { ...f.input, signal: first.signal },
    a,
    f.open,
  );
  const stopB = subscribeSharedHostedCatalogEvents(
    { ...f.input, signal: second.signal },
    b,
    f.open,
  );
  try {
    await flush();
    expect(f.open).toHaveBeenCalledOnce();
    first.abort();
    expect(f.signals[0]!.aborted).toBe(false);
    a.mockClear();
    b.mockClear();
    await f.publisher.publish('changes', event);
    await flush();
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledWith(event);
    second.abort();
    expect(f.signals[0]!.aborted).toBe(true);
    expect(f.listeners.size).toBe(0);
    const stopFresh = subscribeSharedHostedCatalogEvents(
      f.input,
      () => {},
      f.open,
    );
    await flush();
    expect(f.open).toHaveBeenCalledTimes(2);
    stopFresh();
  } finally {
    stopA();
    stopB();
  }
});

it('separates recreated sessions, endpoints and injected transports even for the same actor', async () => {
  const f = fixture();
  const stops = [
    subscribeSharedHostedCatalogEvents(f.input, () => {}, f.open),
    subscribeSharedHostedCatalogEvents(
      { ...f.input, session: { ...f.input.session } },
      () => {},
      f.open,
    ),
    subscribeSharedHostedCatalogEvents(
      { ...f.input, baseUrl: 'https://other.test' },
      () => {},
      f.open,
    ),
    subscribeSharedHostedCatalogEvents(
      { ...f.input, fetch: async () => Response.json({}) },
      () => {},
      f.open,
    ),
  ];
  try {
    await flush();
    expect(f.open).toHaveBeenCalledTimes(4);
  } finally {
    for (const stop of stops) stop();
  }
  expect(f.signals.every((signal) => signal.aborted)).toBe(true);
  expect(f.listeners.size).toBe(0);
});

it.each([false, true])(
  'retires on logout/replacement and never resurrects an earlier actor/session (replacement=%s)',
  async (replacement) => {
    const f = fixture();
    const listener = vi.fn();
    const stop = subscribeSharedHostedCatalogEvents(f.input, listener, f.open);
    await flush();
    listener.mockClear();
    if (f.original.status !== 'authenticated')
      throw Error('Expected authenticated fixture');
    f.switchTo(
      replacement
        ? {
            ...f.original,
            principal: {
              ...f.original.principal,
              userId: 'replacement-user',
              sessionId: 'replacement-session',
            },
          }
        : { status: 'unauthenticated' },
    );
    expect(f.signals[0]!.aborted).toBe(true);
    expect(f.listeners.size).toBe(0);
    await f.publisher.publish('changes', event);
    await flush();
    expect(listener).not.toHaveBeenCalled();
    f.switchTo(f.original);
    expect(() => f.scopes[0]!.assertActive()).toThrow();
    const stopFresh = subscribeSharedHostedCatalogEvents(
      f.input,
      listener,
      f.open,
    );
    await flush();
    expect(f.open).toHaveBeenCalledTimes(2);
    stop();
    stopFresh();
    expect(f.listeners.size).toBe(0);
  },
);

it('cleans a caller aborted by its own synchronous late-connection callback', async () => {
  const f = fixture();
  const stopFirst = subscribeSharedHostedCatalogEvents(
    f.input,
    () => {},
    f.open,
  );
  await flush();
  const controller = new AbortController();
  const stopSecond = subscribeSharedHostedCatalogEvents(
    { ...f.input, signal: controller.signal },
    () => controller.abort(),
    f.open,
  );
  stopFirst();
  stopSecond();
  expect(f.signals[0]!.aborted).toBe(true);
  expect(f.listeners.size).toBe(0);
});

it('does not leak a captured scope if construction throws or the caller was already aborted', () => {
  const f = fixture();
  expect(() =>
    subscribeSharedHostedCatalogEvents(
      f.input,
      () => {},
      () => {
        throw Error('construction failed');
      },
    ),
  ).toThrow('construction failed');
  expect(f.listeners.size).toBe(0);
  const controller = new AbortController();
  controller.abort();
  expect(() =>
    subscribeSharedHostedCatalogEvents(
      { ...f.input, signal: controller.signal },
      () => {},
      f.open,
    ),
  ).toThrow();
  expect(f.open).not.toHaveBeenCalled();
  expect(f.listeners.size).toBe(0);
});

it('does not delete a new group when a synchronous late callback retires the old group and re-subscribes', async () => {
  const f = fixture();
  const stopFirst = subscribeSharedHostedCatalogEvents(
    f.input,
    () => {},
    f.open,
  );
  await flush();
  const controller = new AbortController();
  let stopNew = () => {};
  const newer = vi.fn();
  const stopLate = subscribeSharedHostedCatalogEvents(
    { ...f.input, signal: controller.signal },
    () => {
      controller.abort();
      stopFirst();
      stopNew = subscribeSharedHostedCatalogEvents(f.input, newer, f.open);
    },
    f.open,
  );
  await flush();
  const stopJoined = subscribeSharedHostedCatalogEvents(
    f.input,
    () => {},
    f.open,
  );
  await flush();
  try {
    expect(f.open).toHaveBeenCalledTimes(2);
    await f.publisher.publish('changes', event);
    await flush();
    expect(newer).toHaveBeenCalledWith(event);
  } finally {
    stopLate();
    stopJoined();
    stopNew();
    stopFirst();
  }
  expect(f.listeners.size).toBe(0);
  expect(f.signals.every((signal) => signal.aborted)).toBe(true);
});

it('releases a scope that retires synchronously while its source is subscribing', async () => {
  const f = fixture();
  const stop = subscribeSharedHostedCatalogEvents(
    f.input,
    () => f.switchTo({ status: 'unauthenticated' }),
    f.open,
  );
  await flush();
  stop();
  expect(f.scopes[0]!.signal.aborted).toBe(true);
  expect(f.listeners.size).toBe(0);
  f.switchTo(f.original);
  const stopNew = subscribeSharedHostedCatalogEvents(f.input, () => {}, f.open);
  await flush();
  expect(f.open).toHaveBeenCalledTimes(2);
  stopNew();
  expect(f.listeners.size).toBe(0);
});

it('releases every owner, scope and registry entry when iterator return throws synchronously', async () => {
  const f = fixture();
  const originalOpen = f.open.getMockImplementation()!;
  const close = vi.fn(() => {
    throw Error('broken iterator return');
  });
  f.open.mockImplementation((scope) => {
    const open = originalOpen(scope);
    return async (since, signal) => {
      const iterator = await open(since, signal);
      iterator.return = close;
      return iterator;
    };
  });
  const stopFirst = subscribeSharedHostedCatalogEvents(
    f.input,
    () => {},
    f.open,
  );
  const stopSecond = subscribeSharedHostedCatalogEvents(
    f.input,
    () => {},
    f.open,
  );
  await flush();
  expect(() => f.scopes[0]!.destroy()).not.toThrow();
  expect(close).toHaveBeenCalledOnce();
  expect(f.signals[0]!.aborted).toBe(true);
  expect(f.listeners.size).toBe(0);
  expect(() => {
    stopFirst();
    stopSecond();
  }).not.toThrow();
  const stopFresh = subscribeSharedHostedCatalogEvents(
    f.input,
    () => {},
    f.open,
  );
  await flush();
  expect(f.open).toHaveBeenCalledTimes(2);
  stopFresh();
  expect(f.listeners.size).toBe(0);
  expect(f.signals.every((signal) => signal.aborted)).toBe(true);
});
