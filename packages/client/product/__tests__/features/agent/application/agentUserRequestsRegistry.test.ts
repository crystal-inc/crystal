import type {
  AgentUserRequestStreamItem,
  PendingAgentUserRequest,
} from '@repo/api-contracts';
import { describe, expect, it, vi } from 'vitest';
import { createAgentUserRequestsRegistry } from '@/features/agent/application/agentUserRequestsRegistry';

const pending: PendingAgentUserRequest = {
  requestId: 'request-1',
  sessionId: 'session-1',
  turnId: 'turn-1',
  toolCallId: 'tool-1',
  request: { kind: 'command', command: 'pnpm test' },
  answers: ['allow', 'deny'],
};
const nextRequest = { ...pending, requestId: 'request-2' };

function setup(reconnectDelaysMs?: readonly number[]) {
  const streams: ReadableStreamDefaultController<AgentUserRequestStreamItem>[] =
    [];
  const open = vi.fn((_sessions: readonly string[], signal: AbortSignal) => {
    const stream = new ReadableStream<AgentUserRequestStreamItem>({
      start(controller) {
        streams.push(controller);
        signal.addEventListener(
          'abort',
          () => controller.error(signal.reason),
          {
            once: true,
          },
        );
      },
    });
    return {
      async *[Symbol.asyncIterator]() {
        const reader = stream.getReader();
        try {
          while (true) {
            const item = await reader.read();
            if (item.done) return;
            yield item.value;
          }
        } finally {
          reader.releaseLock();
        }
      },
    };
  });
  const answer = vi.fn(async () => 'gone' as const);
  const registry = createAgentUserRequestsRegistry(
    reconnectDelaysMs ? { reconnectDelaysMs } : {},
  );
  const source = { scope: 'library-1', open, answer };
  return { registry, source, streams, open, answer };
}

describe('agent user requests registry', () => {
  it('folds the stream snapshot, opened and closed updates, and retires a gone answer', async () => {
    const { registry, source, streams, answer } = setup();
    const listener = vi.fn();
    const unsubscribe = registry.subscribe(pending.sessionId, source, listener);
    expect(registry.getSnapshot(pending.sessionId)).toEqual([]);
    await vi.waitFor(() => expect(streams).toHaveLength(1));

    streams[0]!.enqueue({ kind: 'pending', requests: [pending] });
    await vi.waitFor(() =>
      expect(registry.getSnapshot(pending.sessionId)).toEqual([pending]),
    );
    streams[0]!.enqueue({ kind: 'opened', request: nextRequest });
    await vi.waitFor(() =>
      expect(registry.getSnapshot(pending.sessionId)).toEqual([
        pending,
        nextRequest,
      ]),
    );
    streams[0]!.enqueue({ kind: 'closed', requestId: pending.requestId });
    await vi.waitFor(() =>
      expect(registry.getSnapshot(pending.sessionId)).toEqual([nextRequest]),
    );

    const reply = { kind: 'approval', answer: 'deny' } as const;
    await expect(registry.answer(nextRequest.requestId, reply)).resolves.toBe(
      'gone',
    );
    expect(answer).toHaveBeenCalledWith(
      nextRequest.requestId,
      reply,
      expect.any(AbortSignal),
    );
    expect(registry.getSnapshot(pending.sessionId)).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(4);
    unsubscribe();
    registry.dispose();
  });

  it('keeps an answered request retired when a replacement stream delivers an older snapshot', async () => {
    const { registry, source, streams } = setup();
    registry.subscribe(pending.sessionId, source, vi.fn());
    await vi.waitFor(() => expect(streams).toHaveLength(1));
    streams[0]!.enqueue({ kind: 'pending', requests: [pending] });
    await vi.waitFor(() =>
      expect(registry.getSnapshot(pending.sessionId)).toEqual([pending]),
    );
    registry.subscribe('session-2', source, vi.fn());
    await vi.waitFor(() => expect(streams).toHaveLength(2));
    await registry.answer(pending.requestId, {
      kind: 'approval',
      answer: 'allow',
    });
    streams[1]!.enqueue({ kind: 'pending', requests: [pending] });
    streams[1]!.enqueue({ kind: 'opened', request: nextRequest });
    await vi.waitFor(() =>
      expect(registry.getSnapshot(pending.sessionId)).toEqual([nextRequest]),
    );
    registry.dispose();
  });

  it('shares a stream for watched sessions and aborts it on disposal', async () => {
    const { registry, source, open } = setup();
    registry.subscribe(pending.sessionId, source, vi.fn());
    registry.subscribe(pending.sessionId, source, vi.fn());
    registry.subscribe('session-2', source, vi.fn());
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(open.mock.calls[0]?.[0]).toEqual(['session-1', 'session-2']);
    const signal = open.mock.calls[0]?.[1];
    registry.dispose();
    expect(signal?.aborted).toBe(true);
    expect(registry.getSnapshot(pending.sessionId)).toEqual([]);
  });

  it.each(['ends', 'fails'])(
    'opens the stream again while it is watched when it %s',
    async (outcome) => {
      const { registry, source, streams, open } = setup([1]);
      const listener = vi.fn();
      registry.subscribe(pending.sessionId, source, listener);
      await vi.waitFor(() => expect(streams).toHaveLength(1));
      streams[0]!.enqueue({ kind: 'pending', requests: [pending] });
      await vi.waitFor(() =>
        expect(registry.getSnapshot(pending.sessionId)).toEqual([pending]),
      );
      listener.mockClear();
      if (outcome === 'ends') streams[0]!.close();
      else streams[0]!.error(new Error('stream lost'));
      await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2));
      // The question is still asked: nothing said it was answered.
      expect(listener).not.toHaveBeenCalled();
      expect(registry.getSnapshot(pending.sessionId)).toEqual([pending]);
      streams[1]!.enqueue({ kind: 'pending', requests: [] });
      await vi.waitFor(() =>
        expect(registry.getSnapshot(pending.sessionId)).toEqual([]),
      );
      registry.dispose();
    },
  );

  it('forgets the requests when the stream cannot be opened again, and keeps trying', async () => {
    const { registry, source, streams, open } = setup([1]);
    registry.subscribe(pending.sessionId, source, vi.fn());
    await vi.waitFor(() => expect(streams).toHaveLength(1));
    streams[0]!.enqueue({ kind: 'pending', requests: [pending] });
    await vi.waitFor(() =>
      expect(registry.getSnapshot(pending.sessionId)).toEqual([pending]),
    );
    open.mockImplementationOnce(() => {
      throw new Error('helper gone');
    });
    streams[0]!.error(new Error('stream lost'));
    await vi.waitFor(() =>
      expect(registry.getSnapshot(pending.sessionId)).toEqual([]),
    );
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(3));
    streams.at(-1)!.enqueue({ kind: 'pending', requests: [pending] });
    await vi.waitFor(() =>
      expect(registry.getSnapshot(pending.sessionId)).toEqual([pending]),
    );
    registry.dispose();
  });

  it.each(['nobody watches', 'it is disposed'])(
    'does not open the stream again once %s',
    async (end) => {
      vi.useFakeTimers();
      try {
        const { registry, source, streams, open } = setup([1_000]);
        const unsubscribe = registry.subscribe(
          pending.sessionId,
          source,
          vi.fn(),
        );
        await vi.advanceTimersByTimeAsync(0);
        streams[0]!.close();
        await vi.advanceTimersByTimeAsync(0);
        if (end === 'nobody watches') unsubscribe();
        else registry.dispose();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(open).toHaveBeenCalledTimes(1);
        registry.dispose();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('waits longer after each failed attempt', async () => {
    vi.useFakeTimers();
    try {
      const { registry, source, streams, open } = setup([1_000, 5_000]);
      registry.subscribe(pending.sessionId, source, vi.fn());
      await vi.advanceTimersByTimeAsync(0);
      open.mockImplementationOnce(() => {
        throw new Error('helper gone');
      });
      streams[0]!.close();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(open).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(4_999);
      expect(open).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(open).toHaveBeenCalledTimes(3);
      // A snapshot says the helper is back: the next loss is tried at once again.
      streams.at(-1)!.enqueue({ kind: 'pending', requests: [] });
      await vi.advanceTimersByTimeAsync(0);
      streams.at(-1)!.close();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(open).toHaveBeenCalledTimes(4);
      registry.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
