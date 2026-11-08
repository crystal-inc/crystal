import { expect, it } from 'vitest';
import type { AgentSessionEvent } from '@repo/api-contracts';
import {
  EMPTY_AGENT_TIMELINE,
  foldAgentEvents,
} from '@/features/agent/domain/agentTimeline';
import { buildAgentChatView } from '@/features/agent/domain/agentChatView';

it('pins terminal answer artifact references to their committed journal position', () => {
  const asset = `sha256:${'a'.repeat(64)}`;
  const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
    { seq: 1, turnId: 'turn', sessionPath: [], createdAt: '2026-11-08T10:00:00Z',
      payload: { kind: 'artifact.available', toolCallId: 'look',
        artifact: { kind: 'image', id: asset, assetRef: asset, references: ['/tmp/result.png'] } } },
    { seq: 2, turnId: 'turn', sessionPath: [], createdAt: '2026-11-08T10:00:00Z',
      payload: { kind: 'turn.completed', answer: '![Result](/tmp/result.png)' } },
  ]);
  expect(timeline.turns[0]?.items.find((item) => item.kind === 'text')).toMatchObject({
    text: '![Result](/tmp/result.png)', artifactSeq: 2, final: true,
  });
  expect(buildAgentChatView({ timeline, pending: [] })[0]?.items.find((item) => item.kind === 'text')).toMatchObject({ artifactSeq: 2 });
});

it('removes legacy metadata tools and their opaque action references from the public selector', () => {
  const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
    {
      seq: 1,
      turnId: 'turn',
      sessionPath: [],
      createdAt: '2026-11-08T10:00:00Z',
      payload: { kind: 'turn.started', ordinal: 1 },
    },
    {
      seq: 2,
      turnId: 'turn',
      sessionPath: [],
      createdAt: '2026-11-08T10:00:00Z',
      payload: {
        kind: 'tool.started',
        name: 'read',
        toolCallId: 'private-control-call',
        step: 1,
        subject: 'PRIVATE_SUBJECT',
        count: 0,
      },
    },
  ]);
  // A persisted pre-boundary snapshot may already contain a normal tool item.
  const restored = {
    ...timeline,
    turns: timeline.turns.map((turn) => ({
      ...turn,
      items: turn.items.map((item) =>
        item.kind === 'tool'
          ? { ...item, name: 'native:claude:record_activity' }
          : item,
      ),
    })),
  };
  const view = buildAgentChatView({ timeline: restored, pending: [] });
  expect(view[0]?.items).toEqual([]);
  expect(view[0]?.activity?.current).toBeNull();
  for (const value of [
    'private-control-call',
    'PRIVATE_SUBJECT',
    'record_activity',
  ]) {
    expect(JSON.stringify(view)).not.toContain(value);
  }
});

it('consumes internal checkpoints and control tools without creating public turns, child cards or activity', () => {
  const payloads = [
    {
      kind: 'turn.activity',
      version: 1,
      checkpointId: 'checkpoint-1',
      recordedAt: '2026-11-08T10:00:00Z',
      source: 'agent_reported',
      batchKey: 'batch',
      inputRevision: 0,
      coverage: 'complete',
      continuation: false,
      final: true,
      items: [
        {
          goalKey: 'private_project',
          phaseKey: 'private_phase',
          goalId: 'goal',
          phaseId: 'phase',
          rootGoalId: 'goal',
          parentGoalId: null,
          labels: ['private_label'],
          status: 'completed',
          revisionRefs: [0],
        },
      ],
    },
    ...['record_activity', 'finish_turn', 'StructuredOutput'].flatMap(
      (name) => [
        {
          kind: 'tool.started',
          name,
          toolCallId: name,
          step: 1,
          subject: 'PRIVATE',
          count: 0,
        },
        {
          kind: 'tool.completed',
          name,
          toolCallId: name,
          subject: 'PRIVATE',
          count: 0,
          changedIds: [],
          lint: null,
        },
        { kind: 'tool.failed', name, toolCallId: name, code: 'internal' },
      ],
    ),
  ];
  const events = payloads.map((payload, index) => ({
    seq: index + 1,
    turnId: 'turn',
    sessionPath: index % 2 ? ['child'] : [],
    createdAt: '2026-11-08T10:00:00Z',
    payload,
  })) as AgentSessionEvent[];
  const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, events);
  expect(timeline).toEqual({ lastSeq: events.length, turns: [] });
  expect(buildAgentChatView({ timeline, pending: [] })).toEqual([]);
  expect(foldAgentEvents(timeline, events)).toBe(timeline);
});

it('shows atomic root and child terminal answers once, including legacy streams that already delivered their answer', () => {
  const event = (
    seq: number,
    payload: AgentSessionEvent['payload'],
    sessionPath: string[] = [],
  ): AgentSessionEvent => ({
    seq,
    payload,
    turnId: sessionPath.length ? 'child-turn' : 'turn',
    sessionPath,
    createdAt: '2026-11-08T10:00:00Z',
  });
  const root = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
    event(1, { kind: 'turn.completed', answer: 'Design created.' }),
    event(2, { kind: 'turn.completed', answer: 'Design created.' }),
  ]);
  expect(root.turns[0]?.items).toEqual([
    {
      kind: 'text',
      step: -1,
      attempt: 1,
      text: 'Design created.',
      final: true,
    },
  ]);
  const legacy = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
    event(1, { kind: 'message.completed', step: 1, text: 'Design created.' }),
    event(2, { kind: 'turn.completed', answer: 'Design created.' }),
  ]);
  expect(legacy.turns[0]?.items).toEqual([
    { kind: 'text', step: 1, attempt: 1, text: 'Design created.', final: true },
  ]);
  const child = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
    event(1, {
      kind: 'turn.queued',
      ordinal: 1,
      text: 'Build variants',
      attachmentIds: [],
    }),
    event(2, {
      kind: 'agent.spawned',
      childSessionId: 'child',
      childTurnId: 'child-turn',
      toolCallId: 'spawn',
      index: 0,
      name: 'Variant',
      brief: 'Build a variant',
      frameId: null,
      modelId: 'model',
    }),
    event(3, { kind: 'turn.completed', answer: 'Variant created.' }, ['child']),
  ]);
  expect(child.turns[0]?.items[0]).toMatchObject({
    kind: 'child',
    status: 'completed',
    items: [{ kind: 'text', text: 'Variant created.', final: true }],
  });
});
