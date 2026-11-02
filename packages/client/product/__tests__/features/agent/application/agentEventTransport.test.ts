import { expect, it, vi } from 'vitest';
import type {
  AgentSessionEvent,
  AgentSessionsStreamItem,
} from '@repo/api-contracts';
import {
  createAgentEventTransport,
  MAX_AGENT_EVENT_READERS,
  MAX_AGENT_EVENT_QUEUE,
  MAX_AGENT_EVENT_QUEUE_CHARS,
} from '@/features/agent/application/agentEventTransport';

function channel<T>() {
  const queue: T[] = [];
  let readCount = 0;
  let wake: (() => void) | undefined;
  return {
    readCount: () => readCount,
    waiting: () => wake !== undefined,
    push(value: T) {
      queue.push(value);
      wake?.();
      wake = undefined;
    },
    async *read(signal: AbortSignal) {
      while (!signal.aborted) {
        if (queue.length) {
          readCount++;
          yield queue.shift()!;
        } else
          await new Promise<void>((resolve) => {
            wake = resolve;
            signal.addEventListener('abort', () => resolve(), { once: true });
          });
      }
    },
  };
}
const event = (seq: number): AgentSessionEvent => ({
  seq,
  turnId: 'turn',
  sessionPath: [],
  createdAt: '2026-01-01T00:00:00Z',
  payload: { kind: 'message.delta', step: 0, attempt: 1, delta: `text-${seq}` },
});
function setup() {
  const calls: {
    request: { api: object; signal?: AbortSignal; eventScope?: string };
    sessions: readonly { sessionId: string; sinceSeq: number }[];
    signal: AbortSignal;
    stream: ReturnType<typeof channel<AgentSessionsStreamItem>>;
  }[] = [];
  const openBatch = vi.fn(async (request, sessions, signal) => {
    const stream = channel<AgentSessionsStreamItem>();
    calls.push({ request, sessions, signal, stream });
    return stream.read(signal);
  });
  return {
    calls,
    openBatch,
    transport: createAgentEventTransport({ openBatch }),
  };
}

it('coalesces same-origin readers into one batch and preserves each root cursor', async () => {
  const h = setup();
  const account = new AbortController();
  const request = { api: {}, signal: account.signal, eventScope: 'origin' };
  const opening = [
    h.transport.open(request, 'a', 0, new AbortController().signal),
    h.transport.open(
      { ...request, api: {} },
      'b',
      8,
      new AbortController().signal,
    ),
  ];
  const [a, b] = (await Promise.all(opening)).map((stream) =>
    stream[Symbol.asyncIterator](),
  );
  try {
    await vi.waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0]!.sessions).toEqual([
      { sessionId: 'a', sinceSeq: 0 },
      { sessionId: 'b', sinceSeq: 8 },
    ]);
    h.calls[0]!.stream.push({ kind: 'event', sessionId: 'b', item: event(9) });
    h.calls[0]!.stream.push({ kind: 'event', sessionId: 'a', item: event(1) });
    expect((await a!.next()).value).toEqual(event(1));
    expect((await b!.next()).value).toEqual(event(9));
  } finally {
    h.transport.dispose();
  }
});

it('retains queued history and resumes its cursor when another root joins during replay', async () => {
  const h = setup();
  const request = { api: {} };
  const a = (
    await h.transport.open(request, 'a', 0, new AbortController().signal)
  )[Symbol.asyncIterator]();
  try {
    await vi.waitFor(() => expect(h.calls).toHaveLength(1));
    h.calls[0]!.stream.push({ kind: 'event', sessionId: 'a', item: event(1) });
    h.calls[0]!.stream.push({ kind: 'event', sessionId: 'a', item: event(2) });
    expect((await a.next()).value).toEqual(event(1));
    await vi.waitFor(() =>
      expect({
        reads: h.calls[0]!.stream.readCount(),
        waiting: h.calls[0]!.stream.waiting(),
      }).toEqual({ reads: 2, waiting: true }),
    );
    const b = (
      await h.transport.open(request, 'b', 10, new AbortController().signal)
    )[Symbol.asyncIterator]();
    await vi.waitFor(() => expect(h.calls).toHaveLength(2));
    expect(h.calls[0]!.signal.aborted).toBe(true);
    expect(h.calls[1]!.sessions).toEqual([
      { sessionId: 'a', sinceSeq: 2 },
      { sessionId: 'b', sinceSeq: 10 },
    ]);
    h.calls[1]!.stream.push({ kind: 'event', sessionId: 'a', item: event(2) });
    h.calls[1]!.stream.push({ kind: 'event', sessionId: 'a', item: event(3) });
    h.calls[1]!.stream.push({
      kind: 'event',
      sessionId: 'b',
      item: { kind: 'caught-up', seq: 10 },
    });
    expect((await a.next()).value).toEqual(event(2));
    expect((await a.next()).value).toEqual(event(3));
    expect((await b.next()).value).toEqual({ kind: 'caught-up', seq: 10 });
  } finally {
    h.transport.dispose();
  }
});

it('routes permanent root errors without closing or restarting healthy roots', async () => {
  const h = setup();
  const request = { api: {} };
  const [first, second] = await Promise.all(
    ['a', 'b'].map((id) =>
      h.transport.open(request, id, 0, new AbortController().signal),
    ),
  );
  const a = first![Symbol.asyncIterator]();
  const b = second![Symbol.asyncIterator]();
  try {
    await vi.waitFor(() => expect(h.calls).toHaveLength(1));
    h.calls[0]!.stream.push({
      kind: 'error',
      sessionId: 'a',
      code: 'AGENT_ACCESS_DENIED',
    });
    h.calls[0]!.stream.push({ kind: 'event', sessionId: 'b', item: event(1) });
    await expect(a.next()).rejects.toMatchObject({
      code: 'AGENT_ACCESS_DENIED',
    });
    expect((await b.next()).value).toEqual(event(1));
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]!.signal.aborted).toBe(false);
  } finally {
    h.transport.dispose();
  }
});

it('separates origins, account signals, and unscoped API identities', async () => {
  const h = setup();
  const api = {};
  const first = new AbortController();
  const second = new AbortController();
  const requests = [
    { api, eventScope: 'first-link', signal: first.signal },
    { api, eventScope: 'second-link', signal: first.signal },
    { api, eventScope: 'first-link', signal: second.signal },
    { api, signal: first.signal },
    { api: {}, signal: first.signal },
  ];
  try {
    await Promise.all(
      requests.map((request, index) =>
        h.transport.open(
          request,
          `chat-${index}`,
          0,
          new AbortController().signal,
        ),
      ),
    );
    await vi.waitFor(() => expect(h.calls).toHaveLength(5));
    first.abort();
    expect(h.calls.filter((call) => call.signal.aborted)).toHaveLength(4);
    const remaining = h.calls.find((call) => !call.signal.aborted)!;
    expect(remaining.request.signal).toBe(second.signal);
    h.transport.dispose();
    expect(remaining.signal.aborted).toBe(true);
  } finally {
    h.transport.dispose();
  }
});

it('bounds a slow root queue and lets its healthy peer continue', async () => {
  const h = setup();
  const request = { api: {} };
  const [first, second] = await Promise.all(
    ['slow', 'healthy'].map((id) =>
      h.transport.open(request, id, 0, new AbortController().signal),
    ),
  );
  const slow = first![Symbol.asyncIterator]();
  const healthy = second![Symbol.asyncIterator]();
  try {
    await vi.waitFor(() => expect(h.calls).toHaveLength(1));
    for (let seq = 1; seq <= MAX_AGENT_EVENT_QUEUE + 1; seq++)
      h.calls[0]!.stream.push({
        kind: 'event',
        sessionId: 'slow',
        item: event(seq),
      });
    await vi.waitFor(() => expect(h.calls).toHaveLength(2));
    await expect(slow.next()).rejects.toThrow('delivery queue');
    expect(h.calls[1]!.sessions).toEqual([
      { sessionId: 'healthy', sinceSeq: 0 },
    ]);
    h.calls[1]!.stream.push({
      kind: 'event',
      sessionId: 'healthy',
      item: event(1),
    });
    expect((await healthy.next()).value).toEqual(event(1));
  } finally {
    h.transport.dispose();
  }
});

it('bounds total queued payload characters and releases that budget after overflow', async () => {
  const h = setup();
  const request = { api: {} };
  const first = (
    await h.transport.open(request, 'slow', 0, new AbortController().signal)
  )[Symbol.asyncIterator]();
  try {
    await vi.waitFor(() => expect(h.calls).toHaveLength(1));
    const delta = 'x'.repeat(65_536);
    for (
      let seq = 1;
      seq <= Math.ceil(MAX_AGENT_EVENT_QUEUE_CHARS / delta.length) + 1;
      seq++
    )
      h.calls[0]!.stream.push({
        kind: 'event',
        sessionId: 'slow',
        item: {
          ...event(seq),
          payload: { kind: 'message.delta', step: 0, attempt: 1, delta },
        },
      });
    await vi.waitFor(() => expect(h.calls[0]!.signal.aborted).toBe(true));
    await expect(first.next()).rejects.toThrow('delivery queue');
    const recovered = (
      await h.transport.open(request, 'slow', 0, new AbortController().signal)
    )[Symbol.asyncIterator]();
    await vi.waitFor(() => expect(h.calls).toHaveLength(2));
    h.calls[1]!.stream.push({
      kind: 'event',
      sessionId: 'slow',
      item: event(2),
    });
    expect((await recovered.next()).value).toEqual(event(2));
  } finally {
    h.transport.dispose();
  }
});

it('retires a pending source open without letting its late result replace the current replay', async () => {
  let release!: (stream: AsyncIterable<AgentSessionsStreamItem>) => void;
  const held = new Promise<AsyncIterable<AgentSessionsStreamItem>>(
    (resolve) => {
      release = resolve;
    },
  );
  const current = channel<AgentSessionsStreamItem>();
  const staleReturned = vi.fn(async () => ({
    done: true as const,
    value: undefined,
  }));
  const openBatch = vi
    .fn()
    .mockImplementationOnce(() => held)
    .mockImplementation(async (_request, _sessions, signal) =>
      current.read(signal),
    );
  const transport = createAgentEventTransport({ openBatch });
  const request = { api: {} };
  const a = (
    await transport.open(request, 'a', 3, new AbortController().signal)
  )[Symbol.asyncIterator]();
  try {
    await vi.waitFor(() => expect(openBatch).toHaveBeenCalledTimes(1));
    const b = (
      await transport.open(request, 'b', 0, new AbortController().signal)
    )[Symbol.asyncIterator]();
    await vi.waitFor(() => expect(openBatch).toHaveBeenCalledTimes(2));
    expect(openBatch.mock.calls[0]![2].aborted).toBe(true);
    release({
      [Symbol.asyncIterator]: () => ({
        next: async () => ({
          done: false,
          value: { kind: 'event', sessionId: 'a', item: event(99) },
        }),
        return: staleReturned,
      }),
    });
    await vi.waitFor(() => expect(staleReturned).toHaveBeenCalledOnce());
    current.push({ kind: 'event', sessionId: 'a', item: event(4) });
    current.push({ kind: 'event', sessionId: 'b', item: event(1) });
    expect((await a.next()).value).toEqual(event(4));
    expect((await b.next()).value).toEqual(event(1));
  } finally {
    transport.dispose();
  }
});

it('caps active readers and reclaims slots when their individual owner aborts', async () => {
  const h = setup();
  const request = { api: {} };
  const first = new AbortController();
  try {
    await Promise.all(
      Array.from({ length: MAX_AGENT_EVENT_READERS }, (_, index) =>
        h.transport.open(
          request,
          `${index}`,
          0,
          index === 0 ? first.signal : new AbortController().signal,
        ),
      ),
    );
    await expect(
      h.transport.open(request, 'overflow', 0, new AbortController().signal),
    ).rejects.toThrow('Too many');
    first.abort();
    await expect(
      h.transport.open(request, 'replacement', 0, new AbortController().signal),
    ).resolves.toBeDefined();
    await vi.waitFor(() =>
      expect(h.calls.at(-1)!.sessions).toHaveLength(MAX_AGENT_EVENT_READERS),
    );
  } finally {
    h.transport.dispose();
  }
});

it('retires an uncooperative pending read on rotation and disposal without delivering its late frame', async () => {
  let release!: (value: IteratorResult<AgentSessionsStreamItem>) => void;
  const held = new Promise<IteratorResult<AgentSessionsStreamItem>>(
    (resolve) => {
      release = resolve;
    },
  );
  const close = vi.fn(
    () => new Promise<IteratorResult<AgentSessionsStreamItem>>(() => undefined),
  );
  const read = vi.fn(() => held);
  const current = channel<AgentSessionsStreamItem>();
  const retiredListeners: ReturnType<typeof vi.spyOn>[] = [];
  const openBatch = vi.fn(
    async (
      _request,
      _sessions,
      signal: AbortSignal,
    ): Promise<AsyncIterable<AgentSessionsStreamItem>> => {
      retiredListeners.push(vi.spyOn(signal, 'removeEventListener'));
      return openBatch.mock.calls.length === 1
        ? { [Symbol.asyncIterator]: () => ({ next: read, return: close }) }
        : current.read(signal);
    },
  );
  const transport = createAgentEventTransport({ openBatch });
  const request = { api: {} };
  const first = (
    await transport.open(request, 'first', 0, new AbortController().signal)
  )[Symbol.asyncIterator]();
  try {
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
    const second = (
      await transport.open(request, 'second', 0, new AbortController().signal)
    )[Symbol.asyncIterator]();
    await vi.waitFor(() => expect(openBatch).toHaveBeenCalledTimes(2));
    expect(retiredListeners[0]).toHaveBeenCalledWith(
      'abort',
      expect.any(Function),
    );
    current.push({ kind: 'event', sessionId: 'first', item: event(1) });
    current.push({ kind: 'event', sessionId: 'second', item: event(2) });
    expect((await first.next()).value).toEqual(event(1));
    expect((await second.next()).value).toEqual(event(2));
    const waiting = first.next();
    transport.dispose();
    expect(await waiting).toEqual({ done: true, value: undefined });
    release({
      done: false,
      value: { kind: 'event', sessionId: 'first', item: event(99) },
    });
    expect((await first.next()).done).toBe(true);
    expect((await second.next()).done).toBe(true);
    expect(close).toHaveBeenCalled();
  } finally {
    transport.dispose();
  }
});
