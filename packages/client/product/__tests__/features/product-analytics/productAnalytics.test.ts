import { expect, it, vi } from 'vitest';
import { AnalyticsOutbox } from '@/features/product-analytics/core/analyticsOutbox';
import { createProductAnalytics } from '@/features/product-analytics/core/productAnalytics';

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
      categories: false,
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
      categories: false,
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

it('projects an agent journal once across ACK and a new launch without sending source control fields', async () => {
  const { projectAgentFact } =
    await import('@/features/product-analytics/core/agentFacts');
  const name = crypto.randomUUID();
  let fact = projectAgentFact({
    sessionId: 'session',
    turnId: 'task',
    seq: 1,
    createdAt: new Date().toISOString(),
    payload: { kind: 'turn.completed' },
  })!;
  const send = vi.fn(
    async (_account: string, events: readonly { eventId: string }[]) => ({
      acceptedEventIds: events.map((event) => event.eventId),
      rejected: [],
      serverTime: new Date().toISOString(),
    }),
  );
  const options = {
    endpoint: 'test',
    platform: 'macos' as const,
    build: 'one',
    mode: 'remote' as const,
    authorizedAccount: () => 'a',
    online: () => true,
    send,
  };
  const first = createProductAnalytics({
    ...options,
    store: new AnalyticsOutbox({ name }),
  });
  await first.bindAccount('a');
  const policy = {
    accountGeneration: 1,
    deviceGeneration: 1,
    deviceId: crypto.randomUUID(),
    purposes: {
      product: true,
      categories: false,
      replay: false,
      diagnostics: false,
    },
  };
  await first.setConsent(policy);
  fact = { ...fact, occurredAt: new Date(Date.now() + 1).toISOString() };
  await first.capture(fact.data, {
    eventId: fact.eventId,
    occurredAt: fact.occurredAt,
    source: true,
  });
  await first.flush();
  await first.close();
  expect(send).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(send.mock.calls)).not.toContain('"source"');
  send.mockClear();
  const next = createProductAnalytics({
    ...options,
    build: 'two',
    store: new AnalyticsOutbox({ name }),
  });
  await next.bindAccount('a');
  await next.setConsent(policy);
  await next.capture(fact.data, {
    eventId: fact.eventId,
    occurredAt: fact.occurredAt,
    source: true,
  });
  await next.flush();
  expect(send).not.toHaveBeenCalled();
  expect((await next.snapshot()).health.conflicts).toBe(0);
  await next.close();
});
