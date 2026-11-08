import { expect, it, vi } from 'vitest';
import type {
  AnalyticsPrivacyPolicy,
  ProductAnalyticsEvent,
} from '@repo/api-contracts';
import { createAnalyticsPrivacy } from '@/features/analytics-privacy/analyticsPrivacy';
import { AnalyticsOutbox } from '@/features/product-analytics/core/analyticsOutbox';
import { createProductAnalytics } from '@/features/product-analytics/core/productAnalytics';
const ON = {
  product: true,
  categories: true,
  replay: true,
  diagnostics: true,
  rawMemory: true,
};
const OFF = {
  product: false,
  categories: false,
  replay: false,
  diagnostics: false,
  rawMemory: false,
};
function setup(
  options: {
    name?: string;
    values?: Map<string, string>;
    offline?: boolean;
    now?: () => number;
    seed?: boolean;
  } = {},
) {
  const name = options.name ?? crypto.randomUUID();
  const values = options.values ?? new Map<string, string>();
  if (
    options.seed !== false &&
    !values.has('crystal:analytics-privacy:["api","a"]')
  )
    values.set(
      'crystal:analytics-privacy:["api","a"]',
      JSON.stringify({ epoch: 'choice-one', choices: ON }),
    );
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  let connected = !options.offline;
  let authenticated: string | null = options.offline ? null : 'a';
  const store = new AnalyticsOutbox({ name, now: options.now });
  const send = vi.fn(
    async (_account: string, events: readonly ProductAnalyticsEvent[]) => ({
      acceptedEventIds: events.map((e) => e.eventId),
      rejected: [],
      serverTime: new Date().toISOString(),
    }),
  );
  const collector = createProductAnalytics({
    store,
    endpoint: 'api',
    platform: 'macos',
    build: 'test',
    mode: 'remote',
    online: () => connected,
    authorizedAccount: () => authenticated,
    permitted: (categories) => privacy.permits(categories),
    deliveryPermitted: () => !!privacy.current(),
    send,
  });
  const subjectId = crypto.randomUUID();
  let generation = 1;
  let permitted = { ...ON };
  const get = vi.fn(
    async (
      accountId: string,
      deviceId: string,
    ): Promise<AnalyticsPrivacyPolicy> => {
      if (!connected) throw new TypeError('Failed to fetch');
      return {
        accountId,
        deviceId,
        subjectId,
        accountGeneration: generation,
        deviceGeneration: generation,
        revision: generation,
        purposes: {
          product: permitted.product,
          categories: permitted.categories,
          replay: permitted.replay,
          diagnostics: permitted.diagnostics,
        },
        rawMemory: permitted.rawMemory,
      };
    },
  );
  const privacy = createAnalyticsPrivacy({
    endpoint: 'api',
    store,
    collector,
    storage,
    now: options.now,
    changed: vi.fn(),
    api: (account) => ({
      privacyGet: ({ deviceId }) => get(account, deviceId),
      privacyUpdate: async (request) => {
        if (!connected) throw new TypeError('Failed to fetch');
        generation++;
        permitted = { ...request.purposes, rawMemory: request.rawMemory };
        return get(account, request.deviceId);
      },
      privacyErase: async () => ({
        requestId: crypto.randomUUID(),
        status: 'pending',
      }),
      privacyErasureStatus: async () => ({ requests: [] }),
    }),
  });
  return {
    privacy,
    collector,
    store,
    send,
    get,
    name,
    values,
    storage,
    setOffline() {
      connected = false;
    },
    setOnline() {
      connected = true;
      authenticated = 'a';
    },
    async start() {
      await collector.bindAccount('a');
      privacy.bind('a');
      await vi.waitFor(() => expect(privacy.getSnapshot().busy).toBe(false));
      await collector.flush();
    },
    async close() {
      privacy.close();
      await collector.close();
    },
  };
}
it('keeps prior local collection through a transient warm refresh while every delivery purpose is paused', async () => {
  const h = setup();
  await h.start();
  const original = h.privacy.current()!;
  h.setOffline();
  h.send.mockClear();
  await h.privacy.refresh();
  expect(h.privacy.current()).toBeNull();
  expect(h.privacy.collection()?.source).toBe('cached');
  expect(h.privacy.permits(true)).toBe(true);
  expect(await h.privacy.allowsLocalCollection('diagnostics')).toBe(true);
  await h.collector.capture({ type: 'app.ready' });
  const events = (await h.collector.snapshot()).events;
  expect(events).toHaveLength(1);
  expect(events[0]?.consent).toEqual({
    accountGeneration: original.accountGeneration,
    deviceGeneration: original.deviceGeneration,
    deviceId: original.deviceId,
  });
  expect(h.send).not.toHaveBeenCalled();
  await h.close();
});
it('cold offline needs a protected known account and restores only local original-generation data until fresh reconciliation', async () => {
  const first = setup();
  await first.start();
  first.setOffline();
  await first.privacy.refresh();
  await first.collector.capture({ type: 'app.ready' });
  const original = first.privacy.collection()!;
  await first.close();
  const next = setup({ name: first.name, values: first.values, offline: true });
  expect(next.privacy.collection()).toBeNull();
  await next.collector.capture({ type: 'app.ready' });
  expect(next.get).not.toHaveBeenCalled();
  await next.privacy.bindOffline('a');
  expect(next.privacy.collection()?.source).toBe('cached');
  expect(next.privacy.current()).toBeNull();
  await next.collector.capture({
    type: 'output',
    kind: 'export',
    status: 'succeeded',
  });
  expect(next.send).not.toHaveBeenCalled();
  const queued = (await next.collector.snapshot()).events;
  expect(queued.some((event) => event.data.type === 'output')).toBe(true);
  expect(
    queued.every(
      (event) =>
        event.consent?.accountGeneration === original.accountGeneration,
    ),
  ).toBe(true);
  next.setOnline();
  await next.privacy.refresh();
  await next.collector.flush();
  expect((await next.collector.snapshot()).events).toEqual([]);
  expect(next.send).toHaveBeenCalled();
  await next.close();
});
it('does not manufacture offline authority from choices, expired receipts, HTTP refusal or an owner round trip', async () => {
  let now = Date.now();
  const first = setup({ now: () => now });
  await first.start();
  first.setOffline();
  await first.privacy.refresh();
  await first.collector.capture({ type: 'app.ready' });
  await first.close();
  now += 7 * 86400000;
  const expired = setup({
    name: first.name,
    values: first.values,
    offline: true,
    now: () => now,
  });
  await expired.privacy.bindOffline('a');
  expect(expired.privacy.collection()).toBeNull();
  expect(expired.privacy.getSnapshot().collectionStatus).toBe('expired');
  expect((await expired.collector.snapshot()).events).toHaveLength(1);
  await expired.close();
  const missing = setup({ offline: true });
  await missing.privacy.bindOffline('a');
  expect(missing.privacy.permits()).toBe(false);
  await missing.close();
  const denied = setup();
  await denied.start();
  denied.get.mockRejectedValueOnce(
    Object.assign(new Error('refused'), { status: 403 }),
  );
  await denied.privacy.refresh();
  expect(denied.privacy.collection()).toBeNull();
  await denied.privacy.bindOffline('a');
  expect(denied.privacy.permits()).toBe(false);
  await denied.close();
  const switched = setup();
  await switched.start();
  switched.setOffline();
  await switched.privacy.bindOffline('b');
  await switched.privacy.bindOffline('a');
  expect(switched.privacy.collection()).toBeNull();
  await switched.close();
});
it('a local withdrawal fences held cached writers and cannot be undone by restart or a failed request', async () => {
  const first = setup();
  await first.start();
  first.setOffline();
  await first.privacy.refresh();
  const peer = setup({ name: first.name, values: first.values, offline: true });
  await peer.privacy.bindOffline('a');
  expect(peer.privacy.permits()).toBe(true);
  const withdrawing = first.privacy.update(OFF);
  expect(peer.privacy.permits()).toBe(false);
  await withdrawing;
  expect(await peer.privacy.allowsLocalCollection('product')).toBe(false);
  await peer.collector.capture({ type: 'app.ready' });
  expect((await peer.collector.snapshot()).events).toEqual([]);
  await first.close();
  await peer.close();
  const restarted = setup({
    name: first.name,
    values: first.values,
    offline: true,
    seed: false,
  });
  await restarted.privacy.bindOffline('a');
  expect(restarted.privacy.permits()).toBe(false);
  await restarted.close();
});
