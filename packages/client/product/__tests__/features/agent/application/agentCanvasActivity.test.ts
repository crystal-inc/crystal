import { describe, expect, it } from 'vitest';
import type {
  AgentCanvasActivity,
  AgentSessionEvent,
  AgentSessionEventPayload,
} from '@repo/api-contracts';
import { createAgentCanvasActivityStore } from '@/features/agent/application/agentCanvasActivity';

const receipt = {
  generation: 3,
  serverSequence: 8,
  stateHash: `sha256:${'a'.repeat(64)}`,
};
const event = (
  seq: number,
  payload: AgentSessionEventPayload,
  turnId = 't1',
): AgentSessionEvent => ({
  seq,
  turnId,
  payload,
  sessionPath: [],
  createdAt: '2026-10-14T00:00:00Z',
});
const scope = (
  phase: 'started' | 'committed' | 'completed',
): AgentCanvasActivity => ({
  kind: 'canvas.activity',
  activityId: 'call-1',
  phase,
  operation: 'edit',
  pageId: 'p1',
  nodeIds: ['n1'],
  ...(phase === 'committed'
    ? { receipt, createdIds: ['n1'], removedIds: [] }
    : {}),
});

describe('document agent canvas activity', () => {
  it('tracks a child without claiming a canvas frame when target is omitted', () => {
    const store = createAgentCanvasActivityStore();
    store.notePending('s1', 't1', ['selected'], 'p1');
    store.ready('s1');
    store.receive('s1', event(1, { kind: 'turn.started', ordinal: 1 }), 'live');
    store.receive(
      's1',
      event(2, {
        kind: 'agent.spawned',
        childSessionId: 'cs1',
        childTurnId: 'ct1',
        toolCallId: 'spawn-1',
        index: 0,
        frameId: null,
        name: 'Code',
        brief: 'Inspect the project.',
        modelId: 'device-model',
      }),
      'live',
    );
    expect(
      store.getSnapshot().runs.find((run) => run.turnId === 'ct1'),
    ).toMatchObject({ frameIds: [] });
    store.receive(
      's1',
      event(3, {
        kind: 'agent.completed',
        childSessionId: 'cs1',
        childTurnId: 'ct1',
        frameId: null,
        status: 'completed',
        code: null,
      }),
      'live',
    );
    expect(store.getSnapshot().runs.map((run) => run.turnId)).toEqual(['t1']);
    store.dispose();
  });

  it('keeps context reads from claiming or retargeting established frame work', () => {
    const store = createAgentCanvasActivityStore();
    store.notePending('s1', 't1', ['selected'], 'p1');
    store.ready('s1');
    store.receive('s1', event(1, { kind: 'turn.started', ordinal: 1 }), 'live');
    store.receive(
      's1',
      event(2, {
        ...scope('started'),
        operation: 'read',
        nodeIds: ['context'],
      }),
      'live',
    );
    expect(store.getSnapshot().runs[0]?.frameWork).not.toBe(true);
    store.receive('s1', event(3, scope('started')), 'live');
    expect(store.getSnapshot().runs[0]).toMatchObject({
      frameWork: true,
      frameIds: ['n1'],
    });
    store.receive(
      's1',
      event(4, {
        ...scope('started'),
        operation: 'read',
        nodeIds: ['elsewhere'],
      }),
      'live',
    );
    expect(store.getSnapshot().runs[0]).toMatchObject({
      frameWork: true,
      frameIds: ['n1'],
      frameTargets: [{ pageId: 'p1', nodeId: 'n1' }],
    });
    store.dispose();
  });

  it('shows a committed effect only after the exact row has actually applied', () => {
    const store = createAgentCanvasActivityStore();
    store.ready('s1');
    store.receive('s1', event(1, { kind: 'turn.started', ordinal: 1 }), 'live');
    store.receive('s1', event(2, scope('committed')), 'live');
    expect(store.getSnapshot().activities).toEqual([]);
    store.applied({ ...receipt, stateHash: 'wrong' });
    expect(store.getSnapshot().activities).toEqual([]);
    store.applied(receipt);
    expect(store.getSnapshot().activities).toHaveLength(1);
    expect(store.getSnapshot().activities[0]?.createdIds).toEqual(['n1']);
    store.dispose();
  });

  it('joins apply-before-event and consumes a duplicate exactly once', () => {
    const store = createAgentCanvasActivityStore();
    store.ready('s1');
    store.applied(receipt);
    const update = event(1, scope('committed'));
    store.receive('s1', update, 'live');
    const effect = store.getSnapshot().activities[0]!;
    store.consume(effect.key);
    store.receive('s1', update, 'live');
    store.applied(receipt);
    expect(store.getSnapshot().activities).toEqual([]);
    store.dispose();
  });

  it('does not replay old completed work when hydrating history', () => {
    const store = createAgentCanvasActivityStore();
    store.applied(receipt);
    store.receive(
      's1',
      event(1, { kind: 'turn.started', ordinal: 1 }),
      'history',
    );
    store.receive('s1', event(2, scope('started')), 'history');
    store.receive('s1', event(3, scope('committed')), 'history');
    store.receive('s1', event(4, { kind: 'turn.completed' }), 'history');
    store.ready('s1');
    expect(store.getSnapshot().runs).toEqual([]);
    expect(store.getSnapshot().activities).toEqual([]);
    store.dispose();
  });

  it('keeps the run working between tools and cancels only its owner', () => {
    const store = createAgentCanvasActivityStore();
    for (const s of ['s1', 's2']) {
      store.ready(s);
      store.receive(s, event(1, { kind: 'turn.started', ordinal: 1 }), 'live');
    }
    store.receive('s1', event(2, scope('started')), 'live');
    store.receive(
      's1',
      event(3, {
        kind: 'tool.completed',
        toolCallId: 'call-1',
        name: 'edit',
        subject: null,
        count: 1,
        changedIds: ['n1'],
        lint: null,
      }),
      'live',
    );
    expect(store.getSnapshot().runs).toHaveLength(2);
    expect(store.getSnapshot().activities).toEqual([]);
    store.receive('s1', event(4, { kind: 'turn.cancelled' }), 'live');
    expect(store.getSnapshot().runs.map((r) => r.key)).toEqual(['s2:t1']);
    store.dispose();
  });

  it('rehydrates current work quietly and hides uncertain disconnected activity', () => {
    const store = createAgentCanvasActivityStore();
    store.receive(
      's1',
      event(1, { kind: 'turn.started', ordinal: 1 }),
      'history',
    );
    store.receive('s1', event(2, scope('started')), 'history');
    expect(store.getSnapshot().activities).toEqual([]);
    store.ready('s1');
    expect(store.getSnapshot().activities[0]?.animate).toBe(false);
    store.disconnected('s1');
    expect(store.getSnapshot().runs).toEqual([]);
    expect(store.getSnapshot().activities).toEqual([]);
    store.dispose();
  });

  it('keeps old history invisible when a new locally accepted turn is pending', () => {
    const store = createAgentCanvasActivityStore();
    store.notePending('s1', 'new-turn', []);
    store.receive(
      's1',
      event(1, { kind: 'turn.started', ordinal: 1 }, 'old-turn'),
      'history',
    );
    store.receive('s1', event(2, scope('started'), 'old-turn'), 'history');
    expect(store.getSnapshot().runs.map((r) => r.turnId)).toEqual(['new-turn']);
    expect(store.getSnapshot().activities).toEqual([]);
    store.receive(
      's1',
      event(3, { kind: 'turn.completed' }, 'old-turn'),
      'history',
    );
    store.ready('s1');
    expect(store.getSnapshot().runs.map((r) => r.turnId)).toEqual(['new-turn']);
    store.dispose();
  });

  it('drops a delayed committed scope after a newer canonical row supersedes its geometry', () => {
    const store = createAgentCanvasActivityStore();
    store.ready('s1');
    store.applied(receipt);
    store.applied({
      ...receipt,
      serverSequence: 9,
      stateHash: `sha256:${'b'.repeat(64)}`,
    });
    store.receive('s1', event(1, scope('committed')), 'live');
    expect(store.getSnapshot().activities).toEqual([]);
    store.dispose();
  });

  it.each(['event-first', 'apply-first'])(
    'joins actual dependent instance membership with its exact source commit (%s)',
    (order) => {
      const store = createAgentCanvasActivityStore();
      store.ready('s1');
      const commit = event(1, scope('committed'));
      const applied = { ...receipt, nodeIds: ['n1', 'instance-1'] };
      if (order === 'event-first') {
        store.receive('s1', commit, 'live');
        store.applied(applied);
      } else {
        store.applied(applied);
        store.receive('s1', commit, 'live');
      }
      expect(store.getSnapshot().activities[0]?.nodeIds).toEqual([
        'n1',
        'instance-1',
      ]);
      store.dispose();
    },
  );

  it('keeps the just-accepted turn fresh if the first connection drains its events before catch-up', () => {
    const store = createAgentCanvasActivityStore();
    store.notePending('s1', 't1', []);
    store.applied(receipt);
    store.receive('s1', event(1, scope('committed')), 'history');
    store.receive('s1', event(2, { kind: 'turn.completed' }), 'history');
    expect(store.getSnapshot().activities).toEqual([]);
    store.ready('s1');
    expect(store.getSnapshot().activities[0]?.phase).toBe('committed');
    store.dispose();
  });

  it('keeps page and frame ownership through thinking gaps until that run finishes', () => {
    const store = createAgentCanvasActivityStore();
    store.notePending('s1', 't1', ['frame'], 'p1');
    store.ready('s1');
    store.receive('s1', event(1, { kind: 'turn.started', ordinal: 1 }), 'live');
    store.receive(
      's1',
      event(2, { ...scope('started'), nodeIds: ['frame'] }),
      'live',
    );
    store.receive(
      's1',
      event(3, { ...scope('completed'), nodeIds: ['frame'] }),
      'live',
    );
    expect(store.getSnapshot().runs[0]).toMatchObject({
      pageIds: ['p1'],
      frameIds: ['frame'],
    });
    expect(store.getSnapshot().activities).toEqual([]);
    store.receive('s1', event(4, { kind: 'turn.completed' }), 'live');
    expect(store.getSnapshot().runs).toEqual([]);
    store.dispose();
  });

  it('does not redraw canvas chrome when the agent only streams chat text', () => {
    const store = createAgentCanvasActivityStore();
    store.ready('s1');
    const snapshot = store.getSnapshot();
    store.receive(
      's1',
      event(1, {
        kind: 'message.delta',
        step: 0,
        attempt: 1,
        delta: 'Thinking',
      }),
      'live',
    );
    expect(store.getSnapshot()).toBe(snapshot);
    store.dispose();
  });

  it('does not erase a genuinely applied write when a later call or turn fails', () => {
    const store = createAgentCanvasActivityStore();
    store.ready('s1');
    store.applied(receipt);
    store.receive('s1', event(1, scope('committed')), 'live');
    store.receive(
      's1',
      event(2, { kind: 'turn.failed', code: 'deadline-exceeded' }),
      'live',
    );
    expect(store.getSnapshot().activities[0]?.phase).toBe('committed');
    store.dispose();
    store.receive('s1', event(3, scope('committed')), 'live');
    expect(store.getSnapshot().activities).toEqual([]);
  });
});

it('keeps preview geometry separate from canonical receipt joins and real session cursors', () => {
  const store = createAgentCanvasActivityStore();
  store.ready('local-preview');
  store.notePending('local-preview', 'preview', ['n1'], 'p1', {
    taskSessionId: 'first-task',
  });
  store.previewCommit({
    sessionId: 'local-preview',
    turnId: 'preview',
    activityId: 'edit',
    pageId: 'p1',
    nodeId: 'n1',
    before: null,
    after: [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ],
  });
  expect(store.getSnapshot().runs[0]?.taskSessionId).toBe('first-task');
  const preview = store.getSnapshot().activities[0]!;
  expect(preview.receipt).toBeUndefined();
  store.consume(preview.key);
  store.ready('s1');
  store.receive('s1', event(1, scope('committed')), 'live');
  expect(store.getSnapshot().activities).toHaveLength(0);
  store.applied(receipt);
  expect(store.getSnapshot().activities).toHaveLength(1);
  expect(store.getSnapshot().activities[0]?.receipt).toEqual(receipt);
  store.dispose();
});
