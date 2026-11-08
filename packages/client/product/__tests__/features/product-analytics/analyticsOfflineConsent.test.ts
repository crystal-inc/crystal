import { expect, it, vi } from 'vitest';
import { AnalyticsOutbox } from '@/features/product-analytics/core/analyticsOutbox';
import { createProductAnalytics } from '@/features/product-analytics/core/productAnalytics';
import type { AnalyticsPrivacyPolicy } from '@repo/api-contracts';
async function approved(
  store: AnalyticsOutbox,
): Promise<AnalyticsPrivacyPolicy> {
  return {
    accountGeneration: 2,
    deviceGeneration: 3,
    deviceId: await store.privacyDeviceId(),
    accountId: 'a',
    subjectId: crypto.randomUUID(),
    revision: 4,
    purposes: {
      product: true,
      categories: true,
      replay: true,
      diagnostics: true,
    },
    rawMemory: true,
  };
}
function create(store: AnalyticsOutbox, send = vi.fn()) {
  return createProductAnalytics({
    store,
    endpoint: 'https://offline.test',
    platform: 'macos',
    build: 'test',
    mode: 'remote',
    authorizedAccount: () => null,
    online: () => true,
    send,
  });
}
it('restores only prior verified local collection on restart under its original generations, never vendor delivery', async () => {
  const name = crypto.randomUUID();
  const firstStore = new AnalyticsOutbox({ name });
  const policy = await approved(firstStore);
  const first = create(firstStore);
  await first.bindAccount('a');
  await first.setConsent(policy);
  const receipt = await first.cacheCollectionReceipt(
    policy,
    'choice-one',
    Date.now(),
  );
  expect(receipt).not.toBeNull();
  expect(receipt!.policy.purposes.replay).toBe(false);
  expect(receipt!.policy.rawMemory).toBe(false);
  await first.close();
  const store = new AnalyticsOutbox({ name });
  const send = vi.fn();
  const next = create(store, send);
  await next.bindAccount('a');
  const cached = await store.collectionReceipt(next.owner(), 'choice-one');
  expect(await next.restoreCollectionReceipt(cached!)).toBe(true);
  await next.capture({ type: 'app.ready' });
  await next.flush();
  const events = (await next.snapshot()).events;
  expect(events).toHaveLength(1);
  expect(events[0]?.consent).toEqual({
    accountGeneration: policy.accountGeneration,
    deviceGeneration: policy.deviceGeneration,
    deviceId: policy.deviceId,
  });
  expect(send).not.toHaveBeenCalled();
  await next.close();
});
it('an expired receipt denies new restoration without deleting already queued facts', async () => {
  let now = Date.now();
  const store = new AnalyticsOutbox({
    name: crypto.randomUUID(),
    now: () => now,
  });
  const policy = await approved(store);
  const client = create(store);
  await client.bindAccount('a');
  await client.setConsent(policy);
  const receipt = (await client.cacheCollectionReceipt(
    policy,
    'choice-one',
    now,
  ))!;
  await client.capture({ type: 'app.ready' });
  now += 7 * 86400000;
  expect(
    await store.collectionReceipt(client.owner(), 'choice-one'),
  ).toBeNull();
  expect(await client.restoreCollectionReceipt(receipt)).toBe(false);
  expect((await client.snapshot()).events).toHaveLength(1);
  await client.close();
});
it('a held cached receipt cannot cross withdrawal, a changed local choice or A to B to A', async () => {
  const name = crypto.randomUUID();
  const store = new AnalyticsOutbox({ name });
  const peer = new AnalyticsOutbox({ name });
  const policy = await approved(store);
  const client = create(store);
  await client.bindAccount('a');
  await client.setConsent(policy);
  const old = (await client.cacheCollectionReceipt(
    policy,
    'choice-one',
    Date.now(),
  ))!;
  expect(
    await store.collectionReceipt(client.owner(), 'choice-two'),
  ).toBeNull();
  const fence = (await peer.consent(client.owner()))!;
  await peer.transitionConsent(client.owner(), fence.epoch, null);
  expect(await client.restoreCollectionReceipt(old)).toBe(false);
  const fresh = { ...policy, accountGeneration: 4, deviceGeneration: 5 };
  await client.setConsent(fresh);
  await client.cacheCollectionReceipt(fresh, 'choice-two', Date.now());
  await client.bindAccount('b');
  await client.bindAccount('a');
  expect(
    await store.collectionReceipt(client.owner(), 'choice-two'),
  ).toBeNull();
  expect(await client.restoreCollectionReceipt(old)).toBe(false);
  // A newly verified response may reauthorize the same server generation after owner retirement.
  expect(await client.setConsent(fresh)).toBe(true);
  expect(
    await client.cacheCollectionReceipt(fresh, 'choice-two', Date.now()),
  ).not.toBeNull();
  await client.close();
  await peer.close();
});
