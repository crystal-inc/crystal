import type { ProductAnalyticsEvent } from '@repo/api-contracts';
import { expect, it, vi } from 'vitest';
import { AnalyticsOutbox } from '@/features/product-analytics/core/analyticsOutbox';
import { createAnalyticsRuntime } from '@/features/product-analytics/core/analyticsRuntime';

const authority = {
  accountGeneration: 1,
  deviceGeneration: 1,
  deviceId: crypto.randomUUID(),
};
async function append(
  store: AnalyticsOutbox,
  event: Parameters<AnalyticsOutbox['append']>[1],
) {
  const fence = (await store.consent('a'))!;
  return store.append('a', event, fence.epoch);
}
function fact() {
  return {
    schemaVersion: 1,
    eventId: crypto.randomUUID(),
    installId: crypto.randomUUID(),
    launchId: crypto.randomUUID(),
    occurredAt: new Date().toISOString(),
    platform: 'macos',
    build: 'test',
    storage: 'local',
    actor: 'human',
    data: { type: 'app.ready' },
  } as const;
}

it('dry run persists without calling any transport, even when online', async () => {
  const store = new AnalyticsOutbox({ name: crypto.randomUUID() });
  const fence = (await store.transitionConsent('a', null, authority))!;
  const send = vi.fn();
  const runtime = createAnalyticsRuntime({
    store,
    consentEpoch: () => fence.epoch,
    owner: 'a',
    mode: 'local',
    authorized: () => true,
    online: () => true,
    send,
  });
  const stop = runtime.start();
  const event = fact();
  await runtime.capture(event);
  await runtime.flush();
  expect(send).not.toHaveBeenCalled();
  expect(await store.readBatch('a')).toEqual([event]);
  stop();
  await runtime.close();
});

it('retains data across offline, auth failure, account switch and lost ACK', async () => {
  const store = new AnalyticsOutbox({ name: crypto.randomUUID() });
  const fence = (await store.transitionConsent('a', null, authority))!;
  let online = false;
  let authorized = true;
  let failed = true;
  const send = vi.fn(async (events) => {
    if (failed) throw Object.assign(new Error('unavailable'), { status: 401 });
    return {
      acceptedEventIds: events.map((e: { eventId: string }) => e.eventId),
      rejected: [],
      serverTime: new Date().toISOString(),
    };
  });
  const runtime = createAnalyticsRuntime({
    store,
    consentEpoch: () => fence.epoch,
    owner: 'a',
    mode: 'remote',
    authorized: () => authorized,
    online: () => online,
    send,
  });
  const stop = runtime.start();
  const event = fact();
  await runtime.capture(event);
  await runtime.flush();
  expect(send).not.toHaveBeenCalled();
  online = true;
  await runtime.flush();
  expect(await store.readBatch('a')).toEqual([event]);
  authorized = false;
  failed = false;
  await runtime.flush();
  expect(send).toHaveBeenCalledTimes(1);
  authorized = true;
  await runtime.flush();
  expect(await store.readBatch('a')).toEqual([]);
  stop();
  await runtime.close();
});

it('isolates a rejected record without deleting its evidence or blocking the next fact', async () => {
  const store = new AnalyticsOutbox({ name: crypto.randomUUID() });
  const fence = (await store.transitionConsent('a', null, authority))!;
  const one = fact();
  const two = fact();
  const send = vi.fn(async (events: readonly { eventId: string }[]) => ({
    acceptedEventIds: events
      .filter((e) => e.eventId !== one.eventId)
      .map((e) => e.eventId),
    rejected: events.some((e) => e.eventId === one.eventId)
      ? [{ eventId: one.eventId, code: 'conflict' as const }]
      : [],
    serverTime: new Date().toISOString(),
  }));
  await append(store, one);
  await append(store, two);
  const runtime = createAnalyticsRuntime({
    store,
    consentEpoch: () => fence.epoch,
    owner: 'a',
    mode: 'remote',
    authorized: () => true,
    online: () => true,
    send,
  });
  const stop = runtime.start();
  await runtime.flush();
  expect(await store.readBatch('a')).toEqual([]);
  expect(await store.readBatch('a', 20, true)).toEqual([one]);
  expect((await store.health('a')).quarantined).toBe(1);
  stop();
  await runtime.close();
});

it('honours Retry-After despite new captures and does not spin on denied delivery', async () => {
  const store = new AnalyticsOutbox({ name: crypto.randomUUID() });
  const fence = (await store.transitionConsent('a', null, authority))!;
  const send = vi.fn(async () => {
    throw Object.assign(new Error('limited'), {
      status: 429,
      retryAfterMs: 60000,
    });
  });
  const runtime = createAnalyticsRuntime({
    store,
    consentEpoch: () => fence.epoch,
    owner: 'a',
    mode: 'remote',
    authorized: () => true,
    online: () => true,
    send,
  });
  await append(store, fact());
  const stop = runtime.start();
  await runtime.flush();
  expect(send).toHaveBeenCalledTimes(1);
  await runtime.capture(fact());
  await runtime.flush();
  expect(send).toHaveBeenCalledTimes(1);
  stop();
  await runtime.close();
});

it('isolates an invalid HTTP batch record and delivers its valid neighbours', async () => {
  const store = new AnalyticsOutbox({ name: crypto.randomUUID() });
  const fence = (await store.transitionConsent('a', null, authority))!;
  const one = fact();
  const two = fact();
  await append(store, one);
  await append(store, two);
  const send = vi.fn(async (events: readonly { eventId: string }[]) => {
    if (events.some((event) => event.eventId === one.eventId))
      throw Object.assign(new Error('invalid'), { status: 400 });
    return {
      acceptedEventIds: events.map((event) => event.eventId),
      rejected: [],
      serverTime: new Date().toISOString(),
    };
  });
  const runtime = createAnalyticsRuntime({
    store,
    consentEpoch: () => fence.epoch,
    owner: 'a',
    mode: 'remote',
    authorized: () => true,
    online: () => true,
    send,
  });
  const stop = runtime.start();
  await runtime.flush();
  expect(await store.readBatch('a')).toEqual([]);
  expect(await store.readBatch('a', 20, true)).toEqual([one]);
  stop();
  await runtime.close();
});

it('bounds a stalled ingest attempt, retries the same facts, and closes even when the transport ignores abort', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const store = new AnalyticsOutbox({ name: crypto.randomUUID() });
  const fence = (await store.transitionConsent('a', null, authority))!;
  const event = fact();
  await store.append('a', event, fence.epoch);
  const send = vi.fn(
    (_events: readonly ProductAnalyticsEvent[], _signal: AbortSignal) =>
      new Promise<never>(() => {}),
  );
  const runtime = createAnalyticsRuntime({
    store,
    owner: 'a',
    mode: 'remote',
    authorized: () => true,
    online: () => true,
    consentEpoch: () => fence.epoch,
    send,
  });
  const stop = runtime.start();
  try {
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const pending = runtime.flush();
    await vi.advanceTimersByTimeAsync(60000);
    await pending;
    expect(await store.readBatch('a')).toEqual([event]);
    await vi.advanceTimersByTimeAsync(60000);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1]?.[0]).toEqual([event]);
    stop();
    await runtime.close();
  } finally {
    stop();
    await runtime.close();
    vi.clearAllTimers();
    vi.useRealTimers();
  }
});
