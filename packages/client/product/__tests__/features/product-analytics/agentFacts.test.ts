import { expect, it, vi } from 'vitest';
import {
  projectAgentFact,
  projectAgentFacts,
} from '@/features/product-analytics/core/agentFacts';
import { AnalyticsOutbox } from '@/features/product-analytics/core/analyticsOutbox';
import { createProductAnalytics } from '@/features/product-analytics/core/productAnalytics';
import {
  MAX_ANALYTICS_EVENT_BYTES,
  ProductAnalyticsEventSchema,
} from '@repo/api-contracts';

const activity = {
  kind: 'turn.activity',
  version: 1,
  checkpointId: 'checkpoint-1',
  recordedAt: '2026-11-08T10:00:00Z',
  source: 'agent_reported',
  batchKey: 'batch-1',
  inputRevision: 15,
  coverage: 'complete',
  continuation: false,
  final: true,
  items: [
    {
      goalKey: 'design',
      phaseKey: 'rebuild',
      goalId: 'goal-1',
      phaseId: 'phase-1',
      rootGoalId: 'goal-1',
      parentGoalId: null,
      labels: ['reconstruct_design', 'manual_reconstruction'],
      status: 'completed',
      revisionRefs: [0, 15],
    },
  ],
};

it('projects a durable semantic checkpoint without confusing goals, phases and business tools', () => {
  const source = {
    sessionId: 'root',
    turnId: 'turn',
    sessionPath: [],
    seq: 20,
    payload: activity,
  };
  const fact = projectAgentFact(source);
  expect(fact?.data).toEqual({
    type: 'agent.activity',
    taskId: 'turn',
    sessionId: 'root',
    rootSessionId: 'root',
    parentSessionId: null,
    sessionDepth: 0,
    checkpointId: 'checkpoint-1',
    source: 'agent_reported',
    inputRevision: 15,
    coverage: 'complete',
    continuation: false,
    final: true,
    items: [
      {
        goalId: 'goal-1',
        phaseId: 'phase-1',
        rootGoalId: 'goal-1',
        parentGoalId: null,
        labels: ['reconstruct_design', 'manual_reconstruction'],
        requestedLabels: [],
        missingCapabilities: [],
        status: 'completed',
        revisionRefs: [0, 15],
      },
    ],
  });
  expect(fact?.occurredAt).toBe('2026-11-08T10:00:00Z');
  expect(projectAgentFact(source)?.eventId).toBe(fact?.eventId);
  expect(fact?.opportunity).toBeUndefined();
  expect(
    projectAgentFact({ ...source, sessionPath: ['child'] })?.data,
  ).toMatchObject({
    sessionId: 'child',
    rootSessionId: 'root',
    parentSessionId: 'root',
    sessionDepth: 1,
  });
  expect(
    projectAgentFact({
      ...source,
      payload: { ...activity, answer: 'PRIVATE' },
    }),
  ).toBeNull();
});

it.each([
  'record_activity',
  'finish_turn',
  'StructuredOutput',
  'mcp__crystal__record_activity',
  'mcp__crystal__finish_turn',
])('never treats %s as a business tool or opportunity', (name) => {
  for (const kind of ['tool.started', 'tool.completed', 'tool.failed']) {
    expect(
      projectAgentFact({
        sessionId: 'root',
        turnId: 'turn',
        seq: 1,
        payload: { kind, name, toolCallId: 'internal', code: 'missing-tool' },
      }),
    ).toBeNull();
  }
});

it('retains ten independent goals and fifteen phases in stable bounded parts', () => {
  const items = Array.from({ length: 15 }, (_, index) => ({
    ...activity.items[0]!,
    goalKey: `goal${index % 10}`,
    goalId: `goal${index % 10}`,
    rootGoalId: `goal${index % 10}`,
    phaseKey: `phase${index}`,
    phaseId: `phase${index}`,
    labels: ['reconstruct_design'],
    requestedLabels: ['generate_react'],
    missingCapabilities: ['html_import'],
  }));
  const source = {
    sessionId: 'root',
    turnId: 'turn',
    seq: 10,
    payload: { ...activity, items },
  };
  const facts = projectAgentFacts(source);
  expect(facts).toHaveLength(15);
  expect(new Set(facts.map((fact) => fact.eventId)).size).toBe(15);
  const activityFacts = facts.flatMap((fact) =>
    fact.data.type === 'agent.activity' ? [fact.data] : [],
  );
  expect(
    new Set(
      activityFacts.flatMap((fact) => fact.items.map((item) => item.goalId)),
    ).size,
  ).toBe(10);
  expect(
    new Set(
      activityFacts.flatMap((fact) => fact.items.map((item) => item.phaseId)),
    ).size,
  ).toBe(15);
  expect(activityFacts[14]).toMatchObject({
    partIndex: 14,
    partCount: 15,
    items: [
      {
        labels: ['reconstruct_design'],
        requestedLabels: ['generate_react'],
        missingCapabilities: ['html_import'],
      },
    ],
  });
  expect(projectAgentFacts(source)).toEqual(facts);
  expect(
    facts.every(
      (fact) =>
        new TextEncoder().encode(JSON.stringify(fact.data)).length < 7000,
    ),
  ).toBe(true);
});

it('preserves host-observed missing coverage without inventing an agent activity', () => {
  const fact = projectAgentFact({
    sessionId: 'root',
    turnId: 'turn',
    seq: 1,
    payload: {
      ...activity,
      source: 'host_observed',
      coverage: 'unavailable',
      unavailableReason: 'interrupted',
      items: [],
    },
  });
  expect(fact?.data).toMatchObject({
    type: 'agent.activity',
    source: 'host_observed',
    coverage: 'unavailable',
    unavailableReason: 'interrupted',
    items: [],
  });
  expect(fact?.opportunity).toBeUndefined();
  expect(
    projectAgentFact({
      sessionId: 'root',
      turnId: 'turn',
      seq: 1,
      payload: {
        ...activity,
        source: 'host_observed',
        unavailableReason: 'interrupted',
      },
    }),
  ).toBeNull();
});

it('persists a multi-goal checkpoint offline through the existing collector and deduplicates after reopening', async () => {
  const databaseName = crypto.randomUUID();
  const send = vi.fn();
  const create = () =>
    createProductAnalytics({
      store: new AnalyticsOutbox({ name: databaseName }),
      endpoint: 'https://api.test',
      platform: 'macos',
      build: 'test',
      mode: 'local',
      authorizedAccount: () => 'a',
      online: () => false,
      send,
    });
  const facts = projectAgentFacts({
    sessionId: 'root',
    turnId: 'turn',
    seq: 1,
    payload: {
      ...activity,
      items: Array.from({ length: 15 }, (_, index) => ({
        ...activity.items[0]!,
        goalId: `goal-${index % 10}`,
        phaseId: `phase-${index}`,
      })),
    },
  });
  const first = create();
  const consent = {
    accountGeneration: 1,
    deviceGeneration: 1,
    deviceId: crypto.randomUUID(),
    purposes: {
      product: true,
      categories: true,
      replay: false,
      diagnostics: false,
    },
  };
  let occurredAt: string | undefined;
  const capture = async (collector: typeof first) => {
    await collector.bindAccount('a', 'local');
    await collector.setConsent(consent);
    occurredAt ??= new Date(Date.now() + 1).toISOString();
    for (const fact of facts)
      await collector.capture(fact.data, {
        eventId: fact.eventId,
        occurredAt,
        actor: 'agent',
        source: true,
      });
  };
  await capture(first);
  expect((await first.snapshot()).health).toMatchObject({
    records: 15,
    dropped: 0,
    sourceDropped: 0,
  });
  expect(
    (await first.snapshot()).events.every(
      (event) => event.data.type === 'agent.activity',
    ),
  ).toBe(true);
  await first.close();
  const reopened = create();
  await capture(reopened);
  expect((await reopened.snapshot()).health).toMatchObject({
    records: 15,
    dropped: 0,
    conflicts: 0,
  });
  expect(send).not.toHaveBeenCalled();
  await reopened.close();
});

it('keeps maximally populated report items inside the unchanged analytics event byte budget', () => {
  const labels = Array.from({ length: 16 }, () => 'a'.repeat(64));
  const item = {
    ...activity.items[0]!,
    goalId: 'a'.repeat(96),
    phaseId: 'b'.repeat(96),
    rootGoalId: 'c'.repeat(96),
    parentGoalId: 'd'.repeat(96),
    labels,
    requestedLabels: labels,
    missingCapabilities: labels,
    revisionRefs: Array.from({ length: 128 }, () => Number.MAX_SAFE_INTEGER),
  };
  const facts = projectAgentFacts({
    sessionId: 's'.repeat(96),
    sessionPath: ['t'.repeat(96)],
    turnId: 'u'.repeat(96),
    seq: 1,
    payload: {
      ...activity,
      checkpointId: 'x'.repeat(96),
      inputRevision: Number.MAX_SAFE_INTEGER,
      items: [item, { ...item, phaseId: 'e'.repeat(96) }],
    },
  });
  expect(facts).toHaveLength(2);
  for (const fact of facts) {
    const envelope = ProductAnalyticsEventSchema.parse({
      schemaVersion: 1,
      eventId: fact.eventId,
      occurredAt: fact.occurredAt,
      installId: crypto.randomUUID(),
      launchId: crypto.randomUUID(),
      replaySessionId: crypto.randomUUID(),
      platform: 'macos',
      build: 'b'.repeat(128),
      storage: 'local',
      actor: 'agent',
      data: fact.data,
    });
    expect(
      new TextEncoder().encode(JSON.stringify(envelope)).length,
    ).toBeLessThanOrEqual(MAX_ANALYTICS_EVENT_BYTES);
  }
});

it('keeps outcome and correlation without prompts, tool arguments or model costs', () => {
  const source = {
    sessionId: 'session',
    turnId: 'turn',
    seq: 4,
    payload: {
      kind: 'tool.failed',
      toolCallId: 'call',
      name: 'edit',
      code: 'permission-denied',
      subject: 'private document',
      input: 'secret',
    },
  };
  const fact = projectAgentFact(source);
  expect(fact?.data).toMatchObject({
    type: 'agent.tool',
    taskId: 'turn',
    toolCallId: 'call',
    status: 'failed',
  });
  expect(projectAgentFact(source)?.eventId).toBe(fact?.eventId);
  expect(JSON.stringify(fact)).not.toContain('secret');
  expect(JSON.stringify(fact)).not.toContain('private');
  expect(fact?.data).toMatchObject({
    name: 'edit',
    errorCode: 'permission-denied',
  });
  expect(fact?.opportunity?.data).toMatchObject({
    type: 'agent.opportunity',
    reason: 'access',
    evidence: 'observed',
  });
  expect(
    projectAgentFact({
      ...source,
      payload: { kind: 'message.delta', delta: 'secret' },
    }),
  ).toBeNull();
});
