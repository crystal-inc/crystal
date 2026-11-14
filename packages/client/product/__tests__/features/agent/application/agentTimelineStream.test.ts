import { ORPCError } from '@orpc/client';
import { installDevTrace } from '@repo/shared';
import type {
  AgentSessionEvent,
  AgentSessionEventPayload,
} from '@repo/api-contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  createAgentTimelineStream,
  type OpenAgentEvents,
} from '@/features/agent/application/agentTimelineStream';

const event = (
  seq: number,
  payload: AgentSessionEventPayload,
): AgentSessionEvent => ({
  seq,
  turnId: 't1',
  sessionPath: [],
  payload,
  createdAt: '2026-10-01T10:00:00.000Z',
});
const immediately = async () => undefined;
async function* hangUntil(
  signal: AbortSignal,
): AsyncIterable<AgentSessionEvent> {
  await new Promise((resolve) =>
    signal.addEventListener('abort', resolve, { once: true }),
  );
  yield* [];
}

describe('agent timeline stream', () => {
  it('settles a physical canvas write before its host tool finishes other work', async () => {
    const stream = createAgentTimelineStream({
      open: async (_since, signal) =>
        (async function* () {
          yield event(1, {
            kind: 'tool.started',
            step: 0,
            toolCallId: 'spawn',
            name: 'spawn_agents',
            subject: null,
            count: 1,
          });
          yield event(2, {
            kind: 'tool.canvas-targets',
            toolCallId: 'spawn',
            targets: [{ operation: 'create', pageId: 'p', nodeIds: ['frame'] }],
          });
          yield event(3, {
            kind: 'tool.canvas-committed',
            toolCallId: 'spawn',
            createdIds: ['frame'],
            createdRootIds: ['frame'],
            serverSequence: 1,
          });
          yield* hangUntil(signal);
        })(),
    });
    await vi.waitFor(() =>
      expect(stream.getSnapshot().timeline.lastSeq).toBe(3),
    );
    expect(stream.getSnapshot().activeCanvasTargets).toEqual([]);
    expect(stream.getSnapshot().timeline.turns[0]?.items[0]).toMatchObject({
      kind: 'tool',
      status: 'running',
    });
    stream.dispose();
  });

  it('retains only working canvas scopes and clears child descendants at their terminal boundary', async () => {
    const target = (
      seq: number,
      turnId: string,
      sessionPath: string[],
    ): AgentSessionEvent => ({
      ...event(seq, {
        kind: 'tool.canvas-targets',
        toolCallId: 'same-call',
        targets: [{ operation: 'edit', pageId: 'p', nodeIds: ['n'] }],
      }),
      turnId,
      sessionPath,
    });
    const events = [
      target(1, 't1', []),
      target(2, 'ct1', ['child']),
      target(3, 'gt1', ['child', 'grandchild']),
      target(4, 'ct2', ['sibling']),
      {
        ...event(5, {
          kind: 'tool.failed',
          toolCallId: 'same-call',
          name: 'edit',
          code: 'tool-error',
        }),
        turnId: 'ct1',
        sessionPath: ['child'],
      },
      target(6, 'ct1', ['child']),
      event(7, {
        kind: 'agent.completed',
        childSessionId: 'child',
        childTurnId: 'ct1',
        frameId: 'frame',
        status: 'cancelled',
        code: null,
      }),
      event(8, { kind: 'turn.cancelled' }),
    ];
    const stream = createAgentTimelineStream({
      open: async (_since, signal) =>
        (async function* () {
          yield* events;
          yield* hangUntil(signal);
        })(),
    });
    const retained: number[] = [];
    stream.subscribeEvents(() => {
      retained.push(stream.getSnapshot().activeCanvasTargets?.length ?? 0);
    });
    await vi.waitFor(() =>
      expect(stream.getSnapshot().timeline.lastSeq).toBe(8),
    );
    expect(retained).toEqual([1, 2, 3, 4, 3, 4, 2, 0]);
    stream.dispose();
  });

  it('bounds working canvas scopes, traces truncation and releases them on dispose', async () => {
    const trace = installDevTrace();
    trace.clear();
    const stream = createAgentTimelineStream({
      open: async (_since, signal) =>
        (async function* () {
          for (let seq = 1; seq <= 65; seq += 1)
            yield event(seq, {
              kind: 'tool.canvas-targets',
              toolCallId: `c${seq}`,
              targets: [{ operation: 'read', pageId: 'p', nodeIds: ['n'] }],
            });
          yield* hangUntil(signal);
        })(),
    });
    await vi.waitFor(() =>
      expect(stream.getSnapshot().timeline.lastSeq).toBe(65),
    );
    expect(stream.getSnapshot().activeCanvasTargets).toHaveLength(64);
    expect(stream.getSnapshot().activeCanvasTargets?.[0]?.seq).toBe(2);
    expect(
      trace.entries
        .filter(
          (entry) => entry.event === 'design-agent.canvas-targets-truncated',
        )
        .map((entry) => entry.details),
    ).toEqual([{ count: 65, capacity: 64 }]);
    trace.dispose();
    stream.dispose();
    expect(stream.getSnapshot().activeCanvasTargets).toEqual([]);
  });

  it('delivers stream-ready markers without advancing or consuming a durable event seq', async () => {
    const ready: AgentSessionEvent = {
      seq: 0,
      turnId: null,
      sessionPath: [],
      payload: { kind: 'stream.ready' },
      createdAt: '2026-10-01T10:00:00.000Z',
    };
    const stream = createAgentTimelineStream({
      open: async (_since, signal) =>
        (async function* () {
          yield ready;
          yield event(1, { kind: 'turn.started', ordinal: 1 });
          yield { ...ready, seq: 1, createdAt: '2026-10-01T10:00:01.000Z' };
          yield event(2, { kind: 'turn.completed' });
          yield* hangUntil(signal);
        })(),
    });
    const accepted: string[] = [];
    stream.subscribeEvents((value) => {
      accepted.push(`${value.payload.kind}:${value.seq}`);
      if (value.payload.kind === 'stream.ready')
        expect(stream.getSnapshot().readyAtMs).toBe(
          Date.parse(value.createdAt),
        );
    });
    await vi.waitFor(() =>
      expect(stream.getSnapshot().timeline.lastSeq).toBe(2),
    );
    expect(accepted).toEqual([
      'stream.ready:0',
      'turn.started:1',
      'stream.ready:1',
      'turn.completed:2',
    ]);
    expect(stream.getSnapshot().timeline.turns).toHaveLength(1);
    stream.dispose();
  });

  it('delivers only accepted raw events after the snapshot advances', async () => {
    const events = [
      event(1, { kind: 'turn.started', ordinal: 1 }),
      event(1, { kind: 'turn.started', ordinal: 1 }),
      event(2, { kind: 'turn.completed' }),
    ];
    const stream = createAgentTimelineStream({
      open: async (_since, signal) =>
        (async function* () {
          yield* events;
          yield* hangUntil(signal);
        })(),
    });
    const accepted: number[] = [];
    const stop = stream.subscribeEvents((value) => {
      expect(stream.getSnapshot().timeline.lastSeq).toBe(value.seq);
      accepted.push(value.seq);
    });
    await vi.waitFor(() => expect(accepted).toEqual([1, 2]));
    stop();
    stream.dispose();
  });

  it('stops event delivery after unsubscribe while the snapshot stream continues', async () => {
    const gate: {
      first?: (value: AgentSessionEvent) => void;
      second?: (value: AgentSessionEvent) => void;
    } = {};
    const stream = createAgentTimelineStream({
      open: async (_since, signal) =>
        (async function* () {
          yield await new Promise<AgentSessionEvent>((resolve) => {
            gate.first = resolve;
          });
          yield await new Promise<AgentSessionEvent>((resolve) => {
            gate.second = resolve;
          });
          yield* hangUntil(signal);
        })(),
    });
    const accepted: number[] = [];
    const stop = stream.subscribeEvents((value) => {
      accepted.push(value.seq);
    });
    await vi.waitFor(() => expect(gate.first).toBeDefined());
    gate.first!(event(1, { kind: 'turn.started', ordinal: 1 }));
    await vi.waitFor(() => expect(accepted).toEqual([1]));
    stop();
    gate.second!(event(2, { kind: 'turn.completed' }));
    await vi.waitFor(() =>
      expect(stream.getSnapshot().timeline.lastSeq).toBe(2),
    );
    expect(accepted).toEqual([1]);
    stream.dispose();
  });

  it('resumes from the last seq after the stream drops', async () => {
    const since: number[] = [];
    const open: OpenAgentEvents = async (sinceSeq, signal) => {
      since.push(sinceSeq);
      if (since.length === 1)
        return (async function* () {
          yield event(1, { kind: 'turn.started', ordinal: 1 });
          yield event(2, {
            kind: 'message.delta',
            step: 0,
            attempt: 1,
            delta: 'Hel',
          });
          throw new TypeError('Failed to fetch');
        })();
      return (async function* () {
        yield event(2, {
          kind: 'message.delta',
          step: 0,
          attempt: 1,
          delta: 'Hel',
        });
        yield event(3, {
          kind: 'message.delta',
          step: 0,
          attempt: 1,
          delta: 'lo',
        });
        yield* hangUntil(signal);
      })();
    };
    const stream = createAgentTimelineStream({ open, sleep: immediately });
    await vi.waitFor(() =>
      expect(stream.getSnapshot().timeline.lastSeq).toBe(3),
    );
    expect(since).toEqual([0, 2]);
    expect(stream.getSnapshot().timeline.turns[0]!.items).toEqual([
      { kind: 'text', step: 0, attempt: 1, text: 'Hello', final: false },
    ]);
    expect(stream.getSnapshot().connection).toBe('live');
    stream.dispose();
  });

  it('reconnects when the server ends the stream', async () => {
    const since: number[] = [];
    const open: OpenAgentEvents = async (sinceSeq, signal) => {
      since.push(sinceSeq);
      return since.length === 1
        ? (async function* () {
            yield event(1, { kind: 'turn.started', ordinal: 1 });
          })()
        : hangUntil(signal);
    };
    const stream = createAgentTimelineStream({ open, sleep: immediately });
    await vi.waitFor(() => expect(since).toEqual([0, 1]));
    stream.dispose();
  });

  it('clears cached history and stops reconnecting when the session is deleted', async () => {
    const open = vi.fn<OpenAgentEvents>(async () =>
      (async function* () {
        yield event(1, { kind: 'turn.started', ordinal: 1 });
        yield event(2, { kind: 'message.completed', step: 0, text: 'Expired answer' });
        throw new ORPCError('AGENT_NOT_FOUND', { status: 404 });
      })(),
    );
    const stream = createAgentTimelineStream({ open, sleep: immediately });
    await vi.waitFor(() =>
      expect(stream.getSnapshot().connection).toBe('closed'),
    );
    expect(open).toHaveBeenCalledTimes(1);
    expect(stream.getSnapshot().timeline.turns).toEqual([]);
    stream.dispose();
  });

  it('marks catch-up explicitly, isolates observer errors, and never replays a completed effect to a late observer', async () => {
    const stream = createAgentTimelineStream({
      open: async (_since, signal) =>
        (async function* () {
          yield event(1, { kind: 'turn.started', ordinal: 1 });
          yield { kind: 'caught-up' as const, seq: 1 };
          yield event(2, {
            kind: 'canvas.activity',
            activityId: 'c1',
            phase: 'started',
            operation: 'read',
            pageId: 'p1',
            nodeIds: ['n1'],
          });
          yield event(3, {
            kind: 'canvas.activity',
            activityId: 'c1',
            phase: 'completed',
            operation: 'read',
            pageId: 'p1',
            nodeIds: ['n1'],
          });
          yield* hangUntil(signal);
        })(),
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const offError = stream.observe(() => {
      throw new Error('decorative failure');
    });
    const seen = vi.fn();
    const off = stream.observe(seen);
    await vi.waitFor(() =>
      expect(stream.getSnapshot().timeline.lastSeq).toBe(3),
    );
    expect(
      seen.mock.calls.map(([o]) =>
        o.kind === 'event' ? `${o.delivery}:${o.event.seq}` : o.kind,
      ),
    ).toEqual(['history:1', 'ready', 'live:2', 'live:3']);
    const late = vi.fn();
    const offLate = stream.observe(late);
    expect(
      late.mock.calls.map(([o]) =>
        o.kind === 'event' ? o.event.payload.kind : o.kind,
      ),
    ).toEqual(['turn.started', 'canvas.activity', 'ready']);
    expect(late.mock.calls[1]?.[0]).toMatchObject({
      delivery: 'history',
      event: { payload: { phase: 'completed' } },
    });
    expect(stream.getSnapshot().connection).toBe('live');
    off();
    offLate();
    offError();
    stream.dispose();
    errors.mockRestore();
  });

  it('retains the terminal fact for a late observer so an already-ended accepted turn cannot show a stuck loader', async () => {
    const stream = createAgentTimelineStream({
      open: async (_since, signal) =>
        (async function* () {
          yield event(1, { kind: 'turn.started', ordinal: 1 });
          yield event(2, { kind: 'turn.completed' });
          yield { kind: 'caught-up' as const, seq: 2 };
          yield* hangUntil(signal);
        })(),
    });
    await vi.waitFor(() =>
      expect(stream.getSnapshot().timeline.lastSeq).toBe(2),
    );
    const seen = vi.fn();
    const off = stream.observe(seen);
    expect(seen.mock.calls[0]?.[0]).toMatchObject({
      delivery: 'history',
      event: { payload: { kind: 'turn.completed' } },
    });
    off();
    stream.dispose();
  });

  it('rehydrates the assigned child frame between calls for a late canvas observer', async () => {
    const stream = createAgentTimelineStream({
      open: async (_since, signal) =>
        (async function* () {
          yield event(1, { kind: 'turn.started', ordinal: 1 });
          yield event(2, {
            kind: 'agent.spawned',
            childSessionId: 'child-session',
            childTurnId: 'child-turn',
            frameId: 'frame',
            toolCallId: 'spawn',
            index: 0,
            name: null,
            brief: 'Build card',
            modelId: 'crystal:test',
          });
          yield { kind: 'caught-up' as const, seq: 2 };
          yield* hangUntil(signal);
        })(),
    });
    await vi.waitFor(() =>
      expect(stream.getSnapshot().timeline.lastSeq).toBe(2),
    );
    const seen = vi.fn();
    const off = stream.observe(seen);
    expect(
      seen.mock.calls.some(
        ([o]) =>
          o.kind === 'event' &&
          o.event.payload.kind === 'agent.spawned' &&
          o.event.payload.frameId === 'frame',
      ),
    ).toBe(true);
    off();
    stream.dispose();
  });

  it('shows a pending turn until its own user message arrives', async () => {
    const gate: { push: ((value: AgentSessionEvent) => void) | null } = {
      push: null,
    };
    const open: OpenAgentEvents = async (_since, signal) =>
      (async function* () {
        const next = await new Promise<AgentSessionEvent>((resolve) => {
          gate.push = resolve;
        });
        yield next;
        yield* hangUntil(signal);
      })();
    const stream = createAgentTimelineStream({ open, sleep: immediately });
    const seen = vi.fn();
    stream.subscribe(seen);
    stream.notePending({ turnId: 't1', text: 'Make a hero' });
    expect(stream.getSnapshot().pending).toEqual([
      { turnId: 't1', text: 'Make a hero' },
    ]);
    await vi.waitFor(() => expect(gate.push).not.toBeNull());
    gate.push!(
      event(1, {
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Make a hero',
        attachmentIds: [],
      }),
    );
    await vi.waitFor(() => expect(stream.getSnapshot().pending).toEqual([]));
    expect(seen).toHaveBeenCalled();
    stream.dispose();
  });
});

it('uses the local receive clock for a ready marker with an invalid server timestamp', async () => {
  const stream = createAgentTimelineStream({
    now: () => 42_000,
    open: async (_since, signal) =>
      (async function* () {
        yield { ...event(0, { kind: 'stream.ready' }), createdAt: 'invalid' };
        yield* hangUntil(signal);
      })(),
  });
  await vi.waitFor(() => expect(stream.getSnapshot().readyAtMs).toBe(42_000));
  stream.dispose();
});

it.each([0, 2])(
  'reconnects from the folded cursor when ready seq %s drifts from it',
  async (readySeq) => {
    const cursors: number[] = [];
    const accepted: string[] = [];
    const stream = createAgentTimelineStream({
      sleep: immediately,
      open: async (since, signal) => {
        cursors.push(since);
        return (async function* () {
          if (cursors.length === 1) {
            yield event(1, { kind: 'turn.started', ordinal: 1 });
            yield event(readySeq, { kind: 'stream.ready' });
          } else yield event(1, { kind: 'stream.ready' });
          yield* hangUntil(signal);
        })();
      },
    });
    stream.subscribeEvents((value) => accepted.push(value.payload.kind));
    await vi.waitFor(() => expect(cursors).toEqual([0, 1]));
    expect(accepted).toEqual(['turn.started', 'stream.ready']);
    expect(stream.getSnapshot().timeline.lastSeq).toBe(1);
    expect(stream.getSnapshot().readyAtMs).toBeDefined();
    stream.dispose();
  },
);

it.each(['closed', 'reconnecting'] as const)(
  'clears working scopes only for permanent closure, preserving them while %s',
  async (connection) => {
    const stream = createAgentTimelineStream({
      open: async () =>
        (async function* () {
          yield event(1, {
            kind: 'tool.canvas-targets',
            toolCallId: 'tool',
            targets: [{ operation: 'edit', pageId: 'page', nodeIds: ['hero'] }],
          });
          yield event(1, { kind: 'stream.ready' });
          if (connection === 'closed')
            throw new ORPCError('AGENT_ACCESS_DENIED', { status: 403 });
          throw new TypeError('Dropped transport');
        })(),
      sleep: async (_ms, signal) => {
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      },
    });
    await vi.waitFor(() =>
      expect(stream.getSnapshot().connection).toBe(connection),
    );
    expect(stream.getSnapshot().readyAtMs).toBeUndefined();
    if (connection === 'closed')
      expect(stream.getSnapshot().activeCanvasTargets).toEqual([]);
    else
      expect(stream.getSnapshot().activeCanvasTargets).toMatchObject([
        { payload: { kind: 'tool.canvas-targets' } },
      ]);
    stream.dispose();
  },
);

it('preserves a running turn when reconnect retries run out and retries the same cursor once on repeated Retry', async () => {
  vi.useFakeTimers();
  let attempt = 0;
  let release!: () => void;
  let recovered = false;
  const open = vi.fn<OpenAgentEvents>(async (since, signal) => {
    attempt += 1;
    if (attempt === 1)
      return (async function* () {
        yield event(1, { kind: 'turn.started', ordinal: 1 });
        yield { kind: 'caught-up' as const, seq: 1 };
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      })();
    if (!recovered) throw new TypeError('fetch failed');
    return (async function* () {
      yield { kind: 'caught-up' as const, seq: since };
      yield* hangUntil(signal);
    })();
  });
  const stream = createAgentTimelineStream({ open });
  try {
    await vi.advanceTimersByTimeAsync(0);
    release();
    await vi.advanceTimersByTimeAsync(8_250);
    expect(open).toHaveBeenCalledTimes(5);
    expect(stream.getSnapshot().connection).toBe('lost');
    expect(stream.getSnapshot().timeline.turns[0]?.phase).toBe('running');
    expect(stream.getSnapshot().timeline.turns[0]?.endedAtMs).toBeNull();
    recovered = true;
    stream.retryConnection();
    stream.retryConnection();
    await vi.advanceTimersByTimeAsync(0);
    expect(open).toHaveBeenCalledTimes(6);
    expect(open).toHaveBeenLastCalledWith(1, expect.any(AbortSignal));
    expect(stream.getSnapshot().connection).toBe('live');
  } finally {
    stream.dispose();
    vi.useRealTimers();
  }
});

it('catches up automatically after an outage outlasts the initial reconnect attempts', async () => {
  vi.useFakeTimers();
  let available = false;
  const open = vi.fn<OpenAgentEvents>(async (since, signal) => {
    if (since > 0 && !available) throw new TypeError('API restarting');
    return (async function* () {
      if (since === 0) yield event(1, { kind: 'turn.started', ordinal: 1 });
      else yield event(2, { kind: 'turn.completed' });
      yield { kind: 'caught-up' as const, seq: since === 0 ? 1 : 2 };
      if (since > 0) yield* hangUntil(signal);
    })();
  });
  const stream = createAgentTimelineStream({ open });
  try {
    await vi.advanceTimersByTimeAsync(20_000);
    expect(stream.getSnapshot().connection).toBe('lost');
    expect(open).toHaveBeenCalledTimes(5);
    available = true;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(open).toHaveBeenLastCalledWith(1, expect.any(AbortSignal));
    expect(stream.getSnapshot().connection).toBe('live');
    expect(stream.getSnapshot().timeline.turns[0]?.phase).toBe('completed');
  } finally {
    stream.dispose();
    vi.useRealTimers();
  }
});

it.each(['caught-up', 'stream.ready', 'duplicate-event'] as const)(
  'exhausts retries when connections only replay %s and close',
  async (marker) => {
    vi.useFakeTimers();
    const open = vi.fn<OpenAgentEvents>(async () =>
      (async function* () {
        yield event(1, { kind: 'turn.started', ordinal: 1 });
        if (marker === 'caught-up')
          yield { kind: 'caught-up' as const, seq: 1 };
        else if (marker === 'stream.ready')
          yield event(1, { kind: 'stream.ready' });
      })(),
    );
    const stream = createAgentTimelineStream({ open });
    try {
      await vi.advanceTimersByTimeAsync(30_000);
      expect(open).toHaveBeenCalledTimes(5);
      expect(stream.getSnapshot().connection).toBe('lost');
      expect(stream.getSnapshot().timeline.turns[0]?.phase).toBe('running');
    } finally {
      stream.dispose();
      vi.useRealTimers();
    }
  },
);

it('does not create a reconnect wait when a subscriber disposes on its reconnecting publication', async () => {
  vi.useFakeTimers();
  const sleep = vi.fn(async () => undefined);
  const open = vi.fn<OpenAgentEvents>(async () => {
    throw new TypeError('fetch failed');
  });
  const stream = createAgentTimelineStream({ open, sleep });
  stream.subscribe(() => {
    if (stream.getSnapshot().connection === 'reconnecting') stream.dispose();
  });
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(sleep).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(open).toHaveBeenCalledOnce();
  } finally {
    stream.dispose();
    vi.useRealTimers();
  }
});

it('rearms automatic retries when genuinely new timeline progress arrives', async () => {
  vi.useFakeTimers();
  let attempt = 0;
  const open = vi.fn<OpenAgentEvents>(async () =>
    (async function* () {
      attempt += 1;
      yield event(1, { kind: 'turn.started', ordinal: 1 });
      if (attempt === 3)
        yield event(2, {
          kind: 'message.completed',
          step: 0,
          text: 'New progress',
        });
      yield { kind: 'caught-up' as const, seq: attempt >= 3 ? 2 : 1 };
    })(),
  );
  const stream = createAgentTimelineStream({
    open,
    reconnectDelaysMs: [10, 20],
  });
  try {
    await vi.advanceTimersByTimeAsync(200);
    expect(open).toHaveBeenCalledTimes(5);
    expect(stream.getSnapshot().connection).toBe('lost');
    expect(stream.getSnapshot().timeline.lastSeq).toBe(2);
  } finally {
    stream.dispose();
    vi.useRealTimers();
  }
});
