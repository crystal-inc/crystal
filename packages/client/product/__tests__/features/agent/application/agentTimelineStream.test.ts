import { ORPCError } from '@orpc/client';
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

  it('stops for good when the session is gone or forbidden', async () => {
    const open = vi.fn<OpenAgentEvents>(async () => {
      throw new ORPCError('AGENT_NOT_FOUND', { status: 404 });
    });
    const stream = createAgentTimelineStream({ open, sleep: immediately });
    await vi.waitFor(() =>
      expect(stream.getSnapshot().connection).toBe('closed'),
    );
    expect(open).toHaveBeenCalledTimes(1);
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
