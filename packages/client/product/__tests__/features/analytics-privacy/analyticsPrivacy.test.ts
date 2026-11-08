import { expect, it, vi } from 'vitest';
import {
  createAnalyticsPrivacy,
  type PrivacyApi,
} from '@/features/analytics-privacy/analyticsPrivacy';
import { AnalyticsOutbox } from '@/features/product-analytics/core/analyticsOutbox';
import { createProductAnalytics } from '@/features/product-analytics/core/productAnalytics';
import type { AnalyticsPrivacyPolicy } from '@repo/api-contracts';
const OFF = {
  product: false,
  categories: false,
  replay: false,
  diagnostics: false,
  rawMemory: false,
};
function setup() {
  const map = new Map<string, string>();
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
  const store = new AnalyticsOutbox({ name: crypto.randomUUID() });
  const collector = createProductAnalytics({
    store,
    endpoint: 'api',
    mode: 'local',
    build: 'test',
    platform: 'web',
    authorizedAccount: () => 'a',
    send: vi.fn(),
  });
  const subjectId = crypto.randomUUID();
  const policy = (
    accountId: string,
    deviceId: string,
    purposes: AnalyticsPrivacyPolicy['purposes'] = { ...OFF },
    revision = 0,
  ): AnalyticsPrivacyPolicy => ({
    accountId,
    deviceId,
    subjectId,
    accountGeneration: revision,
    deviceGeneration: revision,
    revision,
    purposes,
    rawMemory: false,
  });
  const get = vi.fn(async (accountId: string, deviceId: string) =>
    policy(accountId, deviceId),
  );
  const update = vi.fn(
    async (
      accountId: string,
      request: Parameters<PrivacyApi['privacyUpdate']>[0],
    ) =>
      policy(
        accountId,
        request.deviceId,
        request.purposes,
        request.expectedRevision + 1,
      ),
  );
  const changed = vi.fn();
  const erasureStatus = vi.fn(async () => ({ requests: [] }));
  const privacy = createAnalyticsPrivacy({
    endpoint: 'api',
    store,
    collector,
    storage,
    changed,
    api: (accountId) => ({
      privacyGet: ({ deviceId }) => get(accountId, deviceId),
      privacyUpdate: (request) => update(accountId, request),
      privacyErase: async () => ({
        requestId: crypto.randomUUID(),
        status: 'pending',
      }),
      privacyErasureStatus: erasureStatus,
    }),
  });
  return {
    privacy,
    collector,
    store,
    storage,
    get,
    update,
    policy,
    changed,
    erasureStatus,
    async close() {
      privacy.close();
      await collector.close();
    },
  };
}
it('local device choices restrict account permission and replay remains independent of product', async () => {
  const h = setup();
  await h.collector.bindAccount('a');
  h.privacy.bind('a');
  await vi.waitFor(() => expect(h.privacy.getSnapshot().busy).toBe(false));
  await h.privacy.update({ ...OFF, replay: true });
  expect(h.privacy.current()?.purposes).toEqual({
    product: false,
    categories: false,
    replay: true,
    diagnostics: false,
  });
  expect(h.privacy.permits()).toBe(false);
  await h.collector.capture({ type: 'app.ready' });
  expect((await h.collector.snapshot()).events).toEqual([]);
  expect(h.update).toHaveBeenCalledWith(
    'a',
    expect.objectContaining({
      purposes: {
        product: false,
        categories: false,
        replay: true,
        diagnostics: false,
      },
    }),
  );
  await h.close();
});
it('a delayed A response cannot reopen consent after A to B to A', async () => {
  const h = setup();
  let resolve!: (value: AnalyticsPrivacyPolicy) => void;
  let oldDevice = '';
  h.get.mockImplementationOnce(async (_account, deviceId) => {
    oldDevice = deviceId;
    return new Promise((r) => {
      resolve = r;
    });
  });
  await h.collector.bindAccount('a');
  h.privacy.bind('a');
  await vi.waitFor(() => expect(resolve).toBeTypeOf('function'));
  h.privacy.bind('b');
  h.privacy.bind('a');
  await vi.waitFor(() => expect(h.get).toHaveBeenCalledTimes(2));
  resolve(
    h.policy(
      'a',
      oldDevice,
      { product: true, categories: true, replay: true, diagnostics: true },
      9,
    ),
  );
  await vi.waitFor(() => expect(h.privacy.getSnapshot().busy).toBe(false));
  expect(h.privacy.permits()).toBe(false);
  expect(h.privacy.current()?.purposes.product).toBe(false);
  await h.close();
});
it('shared durable device OFF denies immediately before a storage event or delayed server response', async () => {
  const h = setup();
  await h.collector.bindAccount('a');
  h.privacy.bind('a');
  await vi.waitFor(() => expect(h.privacy.getSnapshot().busy).toBe(false));
  await h.privacy.update({ ...OFF, product: true, categories: true });
  expect(h.privacy.permits(true)).toBe(true);
  h.storage.setItem(
    'crystal:analytics-privacy:["api","a"]',
    JSON.stringify({ epoch: 'other-tab', choices: OFF }),
  );
  expect(h.privacy.current()).toBeNull();
  expect(h.privacy.permits(true)).toBe(false);
  h.privacy.storageChanged('crystal:analytics-privacy:["api","a"]');
  await vi.waitFor(() => expect(h.privacy.getSnapshot().busy).toBe(false));
  expect(h.privacy.permits()).toBe(false);
  await h.close();
});
it('historical erase remains visibly pending and clears local choices synchronously', async () => {
  const h = setup();
  await h.collector.bindAccount('a');
  h.privacy.bind('a');
  await vi.waitFor(() => expect(h.privacy.getSnapshot().busy).toBe(false));
  await h.privacy.update({ ...OFF, product: true });
  const erasing = h.privacy.erase();
  expect(h.privacy.current()).toBeNull();
  expect(h.privacy.getSnapshot().choices).toEqual(OFF);
  await erasing;
  expect(h.privacy.getSnapshot().requests[0]?.status).toBe('pending');
  await h.close();
});

it('failed device persistence remains denied through automatic refresh until an explicit retry', async () => {
  const h = setup();
  await h.collector.bindAccount('a');
  h.privacy.bind('a');
  await vi.waitFor(() => expect(h.privacy.getSnapshot().busy).toBe(false));
  await h.privacy.update({ ...OFF, product: true });
  h.get.mockImplementation(async (account, device) =>
    h.policy(
      account,
      device,
      { product: true, categories: false, replay: false, diagnostics: false },
      1,
    ),
  );
  vi.spyOn(h.storage, 'setItem').mockImplementationOnce(() => {
    throw new Error('storage unavailable');
  });
  await h.privacy.update(OFF);
  expect(h.privacy.current()).toBeNull();
  await h.privacy.refresh();
  expect(h.privacy.current()).toBeNull();
  expect(h.privacy.getSnapshot().error).toContain('Collection remains off');
  await h.close();
});

it('checks local activity receipts without blocking capture on network and rejects them after withdrawal', async () => {
  const h = setup();
  await h.collector.bindAccount('a');
  h.privacy.bind('a');
  await vi.waitFor(() => expect(h.privacy.getSnapshot().busy).toBe(false));
  await h.privacy.update({ ...OFF, product: true, categories: true });
  const current = h.privacy.current()!;
  const expected = {
    accountGeneration: current.accountGeneration,
    deviceGeneration: current.deviceGeneration,
    deviceId: current.deviceId,
  };
  const reads = h.get.mock.calls.length;
  h.get.mockRejectedValue(new TypeError('offline'));
  h.privacy.suspendNetwork();
  expect(await h.privacy.verifyActivityAuthority(expected)).toBe(true);
  expect(h.get).toHaveBeenCalledTimes(reads);
  await h.privacy.update(OFF);
  expect(await h.privacy.verifyActivityAuthority(expected)).toBe(false);
  await h.close();
});

it('starts the account journey at its first valid product grant before ready and never invents another launch on reopt-in', async () => {
  const h = setup();
  await h.collector.bindAccount('a');
  h.privacy.bind('a');
  await vi.waitFor(() => expect(h.privacy.getSnapshot().busy).toBe(false));
  expect((await h.collector.snapshot()).events).toEqual([]);
  const grantedAt = Date.now();
  await h.privacy.update({ ...OFF, product: true });
  await h.collector.capture({ type: 'app.ready' });
  let events = (await h.collector.snapshot()).events;
  expect(events.map((event) => event.data.type)).toEqual([
    'app.started',
    'app.ready',
  ]);
  expect(Date.parse(events[0]!.occurredAt)).toBeGreaterThanOrEqual(grantedAt);
  h.get.mockImplementation(async (account, device) =>
    h.policy(
      account,
      device,
      { product: true, categories: false, replay: false, diagnostics: false },
      1,
    ),
  );
  await h.privacy.refresh();
  expect(
    (await h.collector.snapshot()).events.filter(
      (event) => event.data.type === 'app.started',
    ),
  ).toHaveLength(1);
  h.privacy.bind(null, { preserveJourney: true });
  h.privacy.bind('a');
  await vi.waitFor(() => expect(h.privacy.getSnapshot().busy).toBe(false));
  expect(
    (await h.collector.snapshot()).events.filter(
      (event) => event.data.type === 'app.started',
    ),
  ).toHaveLength(1);
  await h.privacy.update(OFF);
  await h.privacy.update({ ...OFF, product: true });
  await h.collector.capture({ type: 'app.ready' });
  expect(
    (await h.collector.snapshot()).events.map((event) => event.data.type),
  ).toEqual(['app.ready']);
  await h.collector.bindAccount('b');
  h.privacy.bind('b');
  await vi.waitFor(() => expect(h.privacy.getSnapshot().busy).toBe(false));
  await h.privacy.update({ ...OFF, product: true });
  events = (await h.collector.snapshot()).events;
  expect(events.map((event) => event.data.type)).toEqual(['app.started']);
  await h.close();
});

it('separates an unavailable erasure status from freshly verified sharing permission', async () => {
  const h = setup();
  await h.collector.bindAccount('a');
  h.privacy.bind('a');
  await vi.waitFor(() => expect(h.privacy.getSnapshot().busy).toBe(false));
  await h.privacy.update({ ...OFF, product: true });
  h.get.mockImplementation(async (account, device) =>
    h.policy(
      account,
      device,
      { product: true, categories: false, replay: false, diagnostics: false },
      1,
    ),
  );
  h.erasureStatus.mockRejectedValueOnce(new Error('history status offline'));
  await h.privacy.refresh();
  expect(h.privacy.current()?.purposes.product).toBe(true);
  expect(h.privacy.getSnapshot().error).toBeNull();
  expect(h.privacy.getSnapshot().erasureError).toBe(
    'Removal status is unavailable. Refresh to check confirmation.',
  );
  await h.close();
});
