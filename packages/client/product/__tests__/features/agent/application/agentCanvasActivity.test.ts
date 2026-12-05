import { describe, expect, it } from 'vitest';
import {
  codeWorkActivityId,
  type AgentCanvasActivity,
  type AgentSessionEvent,
  type AgentSessionEventPayload,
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
  it('uses the acknowledged code targets even when the turn began in Design', () => {
    const store = createAgentCanvasActivityStore();
    store.ready('s1');
    store.notePending('s1', 't1', ['selection'], 'design-page');
    expect(store.getSnapshot().runs[0]?.codeWork).toBeUndefined();

    store.receive(
      's1',
      event(1, {
        ...scope('started'),
        activityId: codeWorkActivityId('begin'),
        pageId: 'code-page',
        nodeIds: ['hero'],
      }),
      'live',
    );
    expect(store.getSnapshot().runs[0]).toMatchObject({
      codeWork: true,
      codeWorkTargets: [{ pageId: 'code-page', nodeId: 'hero' }],
    });
    expect(store.getSnapshot().activities).toEqual([]);

    store.receive('s1', event(2, scope('started')), 'live');
    expect(store.getSnapshot().runs[0]).toMatchObject({
      frameTargets: [{ pageId: 'p1', nodeId: 'n1' }],
      codeWorkTargets: [{ pageId: 'code-page', nodeId: 'hero' }],
    });

    store.receive('s1', event(3, { kind: 'turn.paused' }), 'live');
    expect(store.getSnapshot().runs).toEqual([]);
    store.receive('s1', event(4, { kind: 'turn.resumed' }), 'live');
    expect(store.getSnapshot().runs[0]?.codeWorkTargets).toEqual([
      { pageId: 'code-page', nodeId: 'hero' },
    ]);
    store.receive('s1', event(5, { kind: 'turn.cancelled' }), 'live');
    expect(store.getSnapshot().runs).toEqual([]);
    store.dispose();
  });

  it('preserves the selected Code scope when a paused turn resumes', () => {
    const store = createAgentCanvasActivityStore();
    store.ready('s1');
    store.notePending('s1', 't1', ['modal'], 'p1', { codeWork: true });
    expect(store.getSnapshot().runs).toHaveLength(1);
    store.receive('s1', event(1, { kind: 'turn.paused' }), 'live');
    expect(store.getSnapshot().runs).toEqual([]);
    store.receive('s1', event(2, { kind: 'turn.resumed' }), 'live');
    expect(store.getSnapshot().runs[0]).toMatchObject({
      codeWork: true,
      frameIds: ['modal'],
      pageIds: ['p1'],
    });
    store.receive('s1', event(3, { kind: 'turn.completed' }), 'live');
    expect(store.getSnapshot().runs).toEqual([]);
    store.dispose();
  });

  it('keeps a delegated Code target in the working scope', () => {
    const store = createAgentCanvasActivityStore();
    store.ready('s1');
    store.notePending('s1', 't1', ['modal'], 'p1', { codeWork: true });
    store.receive(
      's1',
      event(1, {
        kind: 'agent.spawned',
        childSessionId: 'cs1',
        childTurnId: 'ct1',
        toolCallId: 'spawn-1',
        index: 0,
        frameId: 'modal',
        name: null,
        brief: 'Implement the modal.',
        modelId: 'device-model',
      }),
      'live',
    );
    const child = store
      .getSnapshot()
      .runs.find(({ turnId }) => turnId === 'ct1');
    expect(child).toMatchObject({
      codeWork: true,
      assignedFrameIds: ['modal'],
      pageIds: ['p1'],
    });
    store.dispose();
  });

  it('retains explicit and legacy worker frame assignments until their own completion', () => {
    const inputs = [
      {
        label: 'multiple frames',
        frameId: 'a',
        frameIds: ['a', 'b'],
        expected: ['a', 'b'],
      },
      {
        label: 'legacy frame',
        frameId: 'a',
        frameIds: undefined,
        expected: ['a'],
      },
      {
        label: 'explicit empty assignment',
        frameId: 'a',
        frameIds: [],
        expected: [],
      },
      {
        label: 'legacy no frame',
        frameId: null,
        frameIds: undefined,
        expected: [],
      },
    ];
    const store = createAgentCanvasActivityStore();
    try {
      for (const { label, frameId, frameIds, expected } of inputs) {
        const sessionId = `parent-${label}`;
        const childSessionId = `session-${label}`;
        const childTurnId = `turn-${label}`;
        store.ready(sessionId);
        store.receive(
          sessionId,
          event(1, {
            kind: 'agent.spawned',
            childSessionId,
            childTurnId,
            toolCallId: 'spawn-1',
            index: 0,
            frameId,
            ...(frameIds === undefined ? {} : { frameIds }),
            name: null,
            brief: 'Design the assigned variants.',
            modelId: 'device-model',
          }),
          'live',
        );
        expect(
          store.getSnapshot().runs.find((run) => run.turnId === childTurnId),
        ).toMatchObject({
          frameIds: expected,
          frameWork: expected.length > 0,
        });
        store.receive(
          sessionId,
          event(2, {
            kind: 'agent.completed',
            childSessionId,
            childTurnId,
            frameId,
            ...(frameIds === undefined ? {} : { frameIds }),
            status: 'completed',
            code: null,
          }),
          'live',
        );
        expect(store.getSnapshot().runs).toEqual([]);
      }
    } finally {
      store.dispose();
    }
  });

  it.each(['event-first', 'apply-first'])(
    'keeps both assigned variants working while a child writes one frame (%s)',
    (order) => {
      const store = createAgentCanvasActivityStore();
      store.notePending('s1', 't1', [], 'p1');
      store.ready('s1');
      store.receive(
        's1',
        event(1, {
          kind: 'agent.spawned',
          childSessionId: 'cs1',
          childTurnId: 'ct1',
          toolCallId: 'spawn-1',
          index: 0,
          frameId: 'a',
          frameIds: ['a', 'b'],
          name: null,
          brief: 'Design both variants.',
          modelId: 'device-model',
        }),
        'live',
      );
      store.receive(
        's1',
        event(2, { kind: 'turn.started', ordinal: 1 }, 'ct1'),
        'live',
      );
      store.receive(
        's1',
        event(3, { ...scope('started'), nodeIds: ['a'] }, 'ct1'),
        'live',
      );
      expect(
        store.getSnapshot().runs.find((run) => run.turnId === 'ct1'),
      ).toMatchObject({ frameIds: ['a', 'b'], frameWork: true });
      const committed = event(
        4,
        { ...scope('committed'), nodeIds: ['a'] },
        'ct1',
      );
      const applied = {
        ...receipt,
        nodeIds: ['a'],
        targets: [{ pageId: 'p1', nodeId: 'a' }],
      };
      if (order === 'event-first') {
        store.receive('s1', committed, 'live');
        store.applied(applied);
      } else {
        store.applied(applied);
        store.receive('s1', committed, 'live');
      }
      const child = store
        .getSnapshot()
        .runs.find((run) => run.turnId === 'ct1');
      expect(child).toMatchObject({
        frameIds: ['a', 'b'],
        frameWork: true,
        pageIds: ['p1'],
      });
      expect(child?.frameTargets).toBeUndefined();
      store.dispose();
    },
  );

  it.each(['live', 'history'] as const)(
    'transfers only delegated frame ownership from a parent and preserves its other page targets (%s)',
    (delivery) => {
      const store = createAgentCanvasActivityStore();
      store.receive(
        's1',
        event(1, { kind: 'turn.started', ordinal: 1 }),
        delivery,
      );
      store.applied({
        ...receipt,
        nodeIds: ['a', 'b', 'other'],
        targets: [
          { pageId: 'p1', nodeId: 'a' },
          { pageId: 'p1', nodeId: 'b' },
          { pageId: 'p2', nodeId: 'other' },
        ],
      });
      store.receive(
        's1',
        event(2, {
          ...scope('started'),
          pageId: 'p2',
          nodeIds: ['a', 'b', 'other'],
        }),
        delivery,
      );
      store.receive(
        's1',
        event(3, {
          ...scope('committed'),
          pageId: 'p2',
          nodeIds: ['a', 'b', 'other'],
        }),
        delivery,
      );
      store.receive(
        's1',
        event(4, {
          kind: 'agent.spawned',
          childSessionId: 'child',
          childTurnId: 'child-turn',
          toolCallId: 'spawn',
          index: 0,
          frameId: 'a',
          frameIds: ['a', 'b'],
          name: null,
          brief: 'Design the assigned variants.',
          modelId: 'device-model',
        }),
        delivery,
      );
      store.ready('s1');
      expect(
        store.getSnapshot().runs.find((run) => run.turnId === 't1'),
      ).toMatchObject({
        frameWork: true,
        frameIds: ['other'],
        frameTargets: [{ pageId: 'p2', nodeId: 'other' }],
      });
      expect(
        store.getSnapshot().runs.find((run) => run.turnId === 'child-turn'),
      ).toMatchObject({
        frameIds: ['a', 'b'],
        assignedFrameIds: ['a', 'b'],
        frameWork: true,
      });
      store.disconnected('s1');
      expect(store.getSnapshot().runs).toEqual([]);
      store.dispose();
    },
  );

  it.each(['before-handoff', 'after-handoff'] as const)(
    'keeps delegated frames released when the parent scaffold receipt applies %s',
    (order) => {
      const store = createAgentCanvasActivityStore();
      store.ready('s1');
      store.receive(
        's1',
        event(1, { kind: 'turn.started', ordinal: 1 }),
        'live',
      );
      store.receive(
        's1',
        event(2, { ...scope('committed'), nodeIds: ['a', 'b'] }),
        'live',
      );
      if (order === 'before-handoff') store.applied(receipt);
      store.receive(
        's1',
        event(3, {
          kind: 'agent.spawned',
          childSessionId: 'child',
          childTurnId: 'child-turn',
          toolCallId: 'spawn',
          index: 0,
          frameId: 'a',
          frameIds: ['a', 'b'],
          name: null,
          brief: 'Design the assigned variants.',
          modelId: 'device-model',
        }),
        'live',
      );
      if (order === 'after-handoff') store.applied(receipt);
      const parent = () =>
        store.getSnapshot().runs.find((run) => run.turnId === 't1');
      expect(parent()).toMatchObject({ frameIds: [], frameWork: false });
      store.disconnected('s1');
      expect(store.getSnapshot().runs).toEqual([]);
      store.ready('s1');
      expect(parent()).toMatchObject({ frameIds: [], frameWork: false });
      store.receive(
        's1',
        event(4, { ...scope('completed'), nodeIds: ['a', 'b'] }),
        'live',
      );
      expect(parent()).toMatchObject({ frameIds: [], frameWork: false });
      store.receive(
        's1',
        event(5, { ...scope('completed'), nodeIds: [] }),
        'live',
      );
      expect(parent()).toMatchObject({ frameIds: [], frameWork: false });
      for (const [index, operation] of (
        ['read', 'look', 'review'] as const
      ).entries()) {
        store.receive(
          's1',
          event(6 + index, { ...scope('started'), operation, nodeIds: ['a'] }),
          'live',
        );
        expect(parent()).toMatchObject({ frameIds: [], frameWork: false });
      }
      store.receive(
        's1',
        event(9, {
          ...scope('started'),
          activityId: 'new-edit',
          nodeIds: ['a'],
        }),
        'live',
      );
      expect(parent()).toMatchObject({
        frameIds: ['a'],
        frameWork: true,
        frameTargets: [{ pageId: 'p1', nodeId: 'a' }],
      });
      store.dispose();
    },
  );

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
