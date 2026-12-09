import { expect, it, vi } from 'vitest';
import { AnalyticsOutbox } from '@/features/product-analytics/core/analyticsOutbox';
import { createProductAnalytics } from '@/features/product-analytics/core/productAnalytics';

it('attaches the consented desktop origin only to turns owned by the active account', async () => {
  const store = new AnalyticsOutbox({ name: crypto.randomUUID() });
  const analytics = createProductAnalytics({
    store,
    endpoint: 'test',
    platform: 'macos',
    build: 'test',
    mode: 'remote',
    authorizedAccount: () => 'a',
    online: () => false,
    send: vi.fn(),
  });
  try {
    await analytics.bindAccount('a');
    expect(await analytics.agentOrigin('a', 'local')).toBeUndefined();
    const authority = {
      accountGeneration: 1,
      deviceGeneration: 1,
      deviceId: crypto.randomUUID(),
    };
    await analytics.setConsent({
      ...authority,
      purposes: { product: true, replay: false, diagnostics: false },
    });
    expect(await analytics.agentOrigin('a', 'local')).toMatchObject({
      consent: authority,
      platform: 'macos',
      build: 'test',
      storage: 'local',
      installId: await store.installationId(),
    });
    expect(await analytics.agentOrigin('b', 'local')).toBeUndefined();
    await analytics.bindAccount('b');
    expect(await analytics.agentOrigin('a', 'local')).toBeUndefined();
  } finally {
    await analytics.close();
  }
});

it('never claims pre-consent anonymous work on sign in', async () => {
  const store = new AnalyticsOutbox({ name: crypto.randomUUID() });
  const send = vi.fn();
  const analytics = createProductAnalytics({
    store,
    endpoint: 'https://api.test',
    platform: 'macos',
    build: 'test',
    mode: 'local',
    authorizedAccount: () => null,
    send,
  });
  await analytics.capture({ type: 'app.started' });
  await analytics.bindAccount('a');
  await analytics.capture({ type: 'app.ready' });
  expect((await analytics.snapshot()).events).toEqual([]);
  await analytics.bindAccount('b');
  expect((await analytics.snapshot()).events).toEqual([]);
  expect(send).not.toHaveBeenCalled();
  await analytics.close();
});

it('denies delayed capture after an asynchronous account switch', async () => {
  const store = new AnalyticsOutbox({ name: crypto.randomUUID() });
  const analytics = createProductAnalytics({
    store,
    endpoint: 'test',
    platform: 'macos',
    build: 'test',
    mode: 'local',
    authorizedAccount: () => null,
    send: vi.fn(),
  });
  await analytics.bindAccount('a');
  const capture = analytics.capture({ type: 'app.ready' });
  const switchAccount = analytics.bindAccount('b');
  await capture;
  await switchAccount;
  expect((await analytics.snapshot()).events).toEqual([]);
  await analytics.bindAccount('a');
  expect((await analytics.snapshot()).events).toHaveLength(0);
  await analytics.close();
});

it('preserves storage across auth reconciliation and binds late account cleanup to its original owner', async () => {
  const { installProductAnalytics, bindAccountProductTracker } =
    await import('@/features/product-analytics/core/productAnalytics');
  const store = new AnalyticsOutbox({ name: crypto.randomUUID() });
  const analytics = createProductAnalytics({
    store,
    endpoint: 'test',
    platform: 'macos',
    build: 'test',
    mode: 'local',
    authorizedAccount: () => null,
    send: vi.fn(),
  });
  const uninstall = installProductAnalytics(analytics);
  await analytics.bindAccount('a', 'local');
  await analytics.setConsent({
    accountGeneration: 1,
    deviceGeneration: 1,
    deviceId: crypto.randomUUID(),
    purposes: {
      product: true,
      replay: false,
      diagnostics: false,
    },
  });
  await analytics.bindAccount('a'); // online/visibility reconciliation has no new storage decision
  await analytics.capture({ type: 'app.ready' });
  expect((await analytics.snapshot()).events[0]?.storage).toBe('local');
  const closeOldPresence = bindAccountProductTracker('a', { storage: 'local' });
  await analytics.bindAccount('b', 'hosted');
  closeOldPresence({ type: 'error', code: 'react' }); // A's cleanup can follow B's auth notification
  expect((await analytics.snapshot()).events).toEqual([]);
  await analytics.bindAccount('a');
  const facts = (await analytics.snapshot()).events;
  expect(facts).toEqual([]);
  expect(facts.every((event) => event.storage === 'local')).toBe(true);
  uninstall();
  await analytics.close();
});

it('keeps the replay session from the beginning of an asynchronous operation', async () => {
  const { bindProductTracker, installProductAnalytics } =
    await import('@/features/product-analytics/core/productAnalytics');
  let replaySessionId = crypto.randomUUID();
  const firstSession = replaySessionId;
  const collector = createProductAnalytics({
    store: new AnalyticsOutbox({ name: crypto.randomUUID() }),
    endpoint: 'test',
    platform: 'macos',
    build: 'test',
    mode: 'local',
    authorizedAccount: () => null,
    send: vi.fn(),
    replaySessionId: () => replaySessionId,
  });
  await collector.bindAccount('a');
  await collector.setConsent({
    accountGeneration: 1,
    deviceGeneration: 1,
    deviceId: crypto.randomUUID(),
    purposes: {
      product: true,
      replay: true,
      diagnostics: false,
    },
  });
  const uninstall = installProductAnalytics(collector);
  const completed = bindProductTracker();
  replaySessionId = crypto.randomUUID();
  completed({ type: 'output', kind: 'export', status: 'succeeded' });
  expect((await collector.snapshot()).events[0]?.replaySessionId).toBe(
    firstSession,
  );
  uninstall();
  await collector.close();
});
