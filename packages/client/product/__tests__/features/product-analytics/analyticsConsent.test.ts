import { expect, it, vi } from 'vitest';
import { AnalyticsOutbox } from '@/features/product-analytics/core/analyticsOutbox';
import {
  createProductAnalytics,
  bindProductTracker,
  installProductAnalytics,
} from '@/features/product-analytics/core/productAnalytics';

const consent = {
  accountGeneration: 1,
  deviceGeneration: 1,
  deviceId: crypto.randomUUID(),
};
const purposes = {
  product: true,
  categories: false,
  replay: false,
  diagnostics: false,
};
function collector(store: AnalyticsOutbox) {
  return createProductAnalytics({
    store,
    endpoint: 'test',
    platform: 'macos',
    build: 'test',
    mode: 'local',
    authorizedAccount: () => 'a',
    send: vi.fn(),
  });
}
it('does not allocate an installation identity or persist optional events until explicit account consent', async () => {
  const store = new AnalyticsOutbox({ name: crypto.randomUUID() });
  const identity = vi.spyOn(store, 'installationId');
  const client = collector(store);
  await client.capture({ type: 'app.started' });
  await client.bindAccount('a');
  await client.capture({ type: 'app.ready' });
  expect((await client.snapshot()).events).toEqual([]);
  expect(identity).not.toHaveBeenCalled();
  await client.close();
});
it('rejects a delayed write and stale tracker after withdrawal and reopt-in', async () => {
  const store = new AnalyticsOutbox({ name: crypto.randomUUID() });
  const client = collector(store);
  await client.bindAccount('a');
  await client.setConsent({ ...consent, purposes });
  const uninstall = installProductAnalytics(client);
  const stale = bindProductTracker();
  let release!: (id: string) => void;
  vi.spyOn(store, 'installationId').mockImplementationOnce(
    () =>
      new Promise((r) => {
        release = r;
      }),
  );
  const writing = client.capture({ type: 'app.ready' });
  await client.setConsent(null);
  await client.setConsent({
    ...consent,
    accountGeneration: 3,
    deviceGeneration: 3,
    purposes,
  });
  release(crypto.randomUUID());
  await writing;
  stale({ type: 'app.ready' });
  expect((await client.snapshot()).events).toEqual([]);
  await client.capture({ type: 'app.ready' });
  expect((await client.snapshot()).events).toHaveLength(1);
  uninstall();
  await client.close();
});
it('a second tab durable withdrawal rejects stale capture and source receipt even after reopt-in', async () => {
  const name = crypto.randomUUID();
  const store = new AnalyticsOutbox({ name });
  const other = new AnalyticsOutbox({ name });
  const client = collector(store);
  await client.bindAccount('a');
  await client.setConsent({ ...consent, purposes });
  const owner = client.owner();
  const old = await other.consent(owner);
  expect(old).not.toBeNull();
  const denied = await other.transitionConsent(owner, old!.epoch, null);
  await other.transitionConsent(owner, denied!.epoch, {
    ...consent,
    accountGeneration: 3,
    deviceGeneration: 3,
  });
  await client.capture(
    { type: 'agent.task', taskId: 'task', status: 'completed' },
    { source: true, eventId: crypto.randomUUID() },
  );
  expect((await client.snapshot()).events).toEqual([]);
  await client.close();
  await other.close();
});

it('a stale tab cannot restore an older approved generation after a durable denial', async () => {
  const name = crypto.randomUUID();
  const store = new AnalyticsOutbox({ name });
  const other = new AnalyticsOutbox({ name });
  const client = collector(store);
  await client.bindAccount('a');
  await client.setConsent({ ...consent, purposes });
  const before = await other.consent(client.owner());
  await other.transitionConsent(client.owner(), before!.epoch, null);
  expect(await client.setConsent({ ...consent, purposes })).toBe(false);
  await client.capture({ type: 'app.ready' });
  expect((await client.snapshot()).events).toEqual([]);
  await client.close();
  await other.close();
});

it('same-generation refresh preserves durable source receipts and pending offline facts', async () => {
  const store = new AnalyticsOutbox({ name: crypto.randomUUID() });
  const client = collector(store);
  await client.bindAccount('a');
  await client.setConsent({ ...consent, purposes });
  const eventId = crypto.randomUUID();
  const occurredAt = new Date(Date.now() + 1).toISOString();
  await client.capture(
    { type: 'agent.task', taskId: 'task', status: 'completed' },
    { source: true, eventId, occurredAt },
  );
  client.pauseConsent();
  await client.setConsent({ ...consent, purposes });
  await client.capture(
    { type: 'agent.task', taskId: 'task', status: 'completed' },
    { source: true, eventId, occurredAt },
  );
  expect((await client.snapshot()).events).toHaveLength(1);
  expect((await client.snapshot()).health.conflicts).toBe(0);
  await client.close();
});

it('replay permission cannot authorize product persistence at the durable outbox boundary', async () => {
  const store = new AnalyticsOutbox({ name: crypto.randomUUID() });
  const client = collector(store);
  await client.bindAccount('a');
  await client.setConsent({
    ...consent,
    purposes: { ...purposes, product: false, replay: true },
  });
  const fence = (await store.consent(client.owner()))!;
  expect(
    await store.append(
      client.owner(),
      {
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
        consent,
      },
      fence.epoch,
    ),
  ).toBe('denied');
  await client.close();
});

it('two tabs accepting and refreshing the same authority keep both valid writers', async () => {
  const name = crypto.randomUUID();
  const one = collector(new AnalyticsOutbox({ name }));
  const two = collector(new AnalyticsOutbox({ name }));
  await one.bindAccount('a');
  await two.bindAccount('a');
  expect(
    await Promise.all([
      one.setConsent({ ...consent, purposes }),
      two.setConsent({ ...consent, purposes }),
    ]),
  ).toEqual([true, true]);
  await one.capture({ type: 'app.ready' });
  await two.capture({ type: 'app.ready' });
  one.pauseConsent();
  await one.setConsent({ ...consent, purposes });
  await two.capture({ type: 'app.ready' });
  await one.capture({ type: 'app.ready' });
  expect((await one.snapshot()).events).toHaveLength(4);
  await one.close();
  await two.close();
});
