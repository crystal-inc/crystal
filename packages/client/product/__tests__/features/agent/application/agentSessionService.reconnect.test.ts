import { expect, it, vi } from 'vitest';
import { ORPCError } from '@orpc/client';
import type {
  AgentSessionSummary,
  AgentSessionEvent,
} from '@repo/api-contracts';
import { createAgentSessionService } from '@/features/agent/application/agentSessionService';
import type { AiDeviceConnection } from '@/features/ai-agent/aiExecutionService';
import type { ApiClient } from '@/shared/api/client';
import { fakeAgentEventsMany } from '../_agentEventsMany';

const summary: AgentSessionSummary = {
  sessionId: 'session',
  documentId: 'document',
  title: null,
  model: { id: 'device:model', executionLocation: 'device' },
  lastTurn: null,
  createdAt: new Date(0).toISOString(),
};
const device = {
  kind: 'connected',
  deviceId: 'mac',
  connectionId: 'connection',
} as const;
const editorContext = { pageId: null, selectedIds: [] };
function setup(location: 'crystal' | 'device' = 'device') {
  let connected!: (
    device: Extract<AiDeviceConnection, { kind: 'connected' }>,
  ) => void;
  let owner = new AbortController();
  let currentDevice: Extract<AiDeviceConnection, { kind: 'connected' }> =
    device;
  let turnNumber = 0;
  const cancelTurn = vi.fn(async (_input: { turnId: string }) => ({
    result: 'requested' as const,
  }));
  const rebindSession = vi.fn(async (_input: { sessionId: string }) => ({
    connected: true,
  }));
  const events = vi.fn(
    async (_input: unknown, { signal }: { signal: AbortSignal }) =>
      (async function* (): AsyncIterable<AgentSessionEvent> {
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
        yield* [];
      })(),
  );
  const agent = {
    listSessions: async () => ({
      sessions: [
        {
          ...summary,
          model: { ...summary.model, executionLocation: location },
        },
      ],
    }),
    sendMessage: vi.fn(async () => ({ turnId: `turn-${++turnNumber}` })),
    cancelTurn,
    rebindSession,
    events,
    eventsMany: fakeAgentEventsMany(events),
  };
  const api = { agent } as unknown as Pick<ApiClient, 'agent'>;
  const service = createAgentSessionService({
    api,
    captureRequest: () => ({
      api,
      signal: owner.signal,
      getAuthorization: async () => ({
        credential: 'original',
        credentials: 'include',
        headers: {},
      }),
    }),
    connectDevice: async () => currentDevice,
    subscribeDeviceConnected: (listener) => {
      connected = listener;
      return () => undefined;
    },
    uploadBaseUrl: '',
    getAuthorization: async () => ({
      credential: 'current',
      credentials: 'include',
      headers: {},
    }),
    reconnectDelaysMs: [1],
    rebindRetryDelayMs: 1,
  });
  return {
    service,
    agent,
    cancelTurn,
    rebindSession,
    events,
    connect: (connectionId = 'reconnected') => {
      currentDevice = { ...device, connectionId };
      connected(currentDevice);
    },
    changeOwner: () => {
      owner.abort();
      owner = new AbortController();
    },
    send: () =>
      service.sendMessage({
        documentId: 'document',
        sessionId: 'session',
        text: 'Do the remaining work',
        editorContext,
      }),
  };
}

it('keeps Stop pending on transport failure, deduplicates it, and confirms the exact turn before reconnect rebind', async () => {
  const h = setup();
  let acknowledge!: () => void;
  h.cancelTurn.mockRejectedValueOnce(new TypeError('fetch failed'));
  h.cancelTurn.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      acknowledge = resolve;
    });
    return { result: 'requested' };
  });
  try {
    await h.service.listSessions('document');
    await h.send();
    h.rebindSession.mockClear();
    await h.service.cancelTurn('turn-1');
    expect(h.service.isStopping('turn-1')).toBe(true);
    h.connect();
    await vi.waitFor(() => expect(h.cancelTurn).toHaveBeenCalledTimes(2));
    expect(h.rebindSession).not.toHaveBeenCalled();
    const duplicate = h.service.cancelTurn('turn-1');
    expect(h.cancelTurn).toHaveBeenCalledTimes(2);
    acknowledge();
    await duplicate;
    await vi.waitFor(() => expect(h.rebindSession).toHaveBeenCalledOnce());
    expect(h.cancelTurn.mock.calls.map(([input]) => input.turnId)).toEqual([
      'turn-1',
      'turn-1',
    ]);
    expect(h.agent.sendMessage).toHaveBeenCalledOnce();
    expect(h.service.isStopping('turn-1')).toBe(true);
  } finally {
    h.service.dispose();
  }
});

it('retries pending Stop for a server-paid turn before opening its recovered event stream', async () => {
  const h = setup('crystal');
  const order: string[] = [];
  h.cancelTurn.mockRejectedValueOnce(new TypeError('fetch failed'));
  h.cancelTurn.mockImplementationOnce(async () => {
    order.push('stop');
    return { result: 'requested' };
  });
  h.events.mockRejectedValueOnce(new TypeError('stream failed'));
  h.events.mockImplementationOnce(async (_input, { signal }) => {
    order.push('events');
    return (async function* (): AsyncIterable<AgentSessionEvent> {
      yield {
        seq: 1,
        turnId: 'turn-1',
        sessionPath: [],
        createdAt: new Date(0).toISOString(),
        payload: { kind: 'turn.cancelled' },
      };
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
    })();
  });
  try {
    await h.service.listSessions('document');
    await h.send();
    await h.service.cancelTurn('turn-1');
    const release = h.service.timelines.subscribe('session', () => undefined);
    await vi.waitFor(() => expect(h.events).toHaveBeenCalledTimes(2));
    expect(order).toEqual(['stop', 'events']);
    await vi.waitFor(() => expect(h.service.isStopping('turn-1')).toBe(false));
    expect(h.agent.sendMessage).toHaveBeenCalledOnce();
    release();
  } finally {
    h.service.dispose();
  }
});

it.each(['account', 'dispose'] as const)(
  'retires pending Stop on %s so it cannot cancel a later turn',
  async (reason) => {
    const h = setup();
    h.cancelTurn.mockRejectedValueOnce(new TypeError('fetch failed'));
    try {
      await h.service.listSessions('document');
      await h.send();
      await h.service.cancelTurn('turn-1');
      expect(h.service.isStopping('turn-1')).toBe(true);
      if (reason === 'dispose') h.service.dispose();
      else {
        h.changeOwner();
        await h.service.listSessions('document');
        await h.send();
      }
      expect(h.service.isStopping('turn-1')).toBe(false);
      h.connect();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(h.cancelTurn).toHaveBeenCalledOnce();
      expect(h.service.isStopping('turn-2')).toBe(false);
    } finally {
      h.service.dispose();
    }
  },
);

it('keeps a previous chat’s pending Stop scoped to its exact turn when another chat starts', async () => {
  const h = setup('crystal');
  h.cancelTurn.mockRejectedValueOnce(new TypeError('fetch failed'));
  try {
    await h.service.listSessions('document');
    await h.send();
    await h.service.cancelTurn('turn-1');
    await h.service.sendMessage({
      documentId: 'document',
      sessionId: 'other-chat',
      text: 'Independent work',
      editorContext,
    });
    await h.service.retryConnection('session');
    expect(h.cancelTurn.mock.calls.map(([input]) => input.turnId)).toEqual([
      'turn-1',
      'turn-1',
    ]);
    expect(h.service.isStopping('turn-2')).toBe(false);
    expect(h.agent.sendMessage).toHaveBeenCalledTimes(2);
  } finally {
    h.service.dispose();
  }
});

it('bounds session rebind attempts and explicit Retry recovers the same session without resending its message', async () => {
  vi.useFakeTimers();
  const h = setup();
  try {
    await h.service.listSessions('document');
    h.rebindSession.mockRejectedValue(new TypeError('fetch failed'));
    h.connect();
    await vi.advanceTimersByTimeAsync(100);
    expect(h.rebindSession).toHaveBeenCalledTimes(4);
    expect(h.service.getConnectionStatus('session')).toBe('lost');
    expect(h.service.getConnectionStatus('other-chat')).not.toBe('lost');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.rebindSession).toHaveBeenCalledTimes(4);
    h.rebindSession.mockResolvedValue({ connected: true });
    await h.service.retryConnection('session');
    await vi.advanceTimersByTimeAsync(1);
    expect(h.rebindSession).toHaveBeenCalledTimes(5);
    expect(h.service.getConnectionStatus('session')).not.toBe('lost');
    expect(
      h.rebindSession.mock.calls.every(
        ([input]) => input.sessionId === 'session',
      ),
    ).toBe(true);
    expect(h.agent.sendMessage).not.toHaveBeenCalled();
  } finally {
    h.service.dispose();
    vi.useRealTimers();
  }
});

it('clears exhausted reconnect status after a foreground message successfully rebinds the session', async () => {
  vi.useFakeTimers();
  const h = setup();
  try {
    await h.service.listSessions('document');
    h.rebindSession.mockRejectedValue(new TypeError('fetch failed'));
    h.connect();
    await vi.advanceTimersByTimeAsync(100);
    expect(h.rebindSession).toHaveBeenCalledTimes(4);
    expect(h.service.getConnectionStatus('session')).toBe('lost');

    h.rebindSession.mockResolvedValue({ connected: true });
    await h.send();

    expect(h.rebindSession).toHaveBeenCalledTimes(5);
    expect(h.agent.sendMessage).toHaveBeenCalledOnce();
    expect(h.service.getConnectionStatus('session')).toBe('idle');
  } finally {
    h.service.dispose();
    vi.useRealTimers();
  }
});

it('a delayed old connection rebind cannot clear a newer connection failure or send a message', async () => {
  vi.useFakeTimers();
  const h = setup();
  let release!: () => void;
  const reply = new Promise<{ connected: boolean }>((resolve) => {
    release = () => resolve({ connected: true });
  });
  let sending: Promise<unknown> | undefined;
  try {
    await h.service.listSessions('document');
    h.connect('old-connection');
    await vi.advanceTimersByTimeAsync(1);
    h.rebindSession.mockImplementationOnce(async () => reply);
    h.rebindSession.mockRejectedValue(new TypeError('fetch failed'));
    sending = h.send();
    void sending.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(1);
    h.connect('new-connection');
    await vi.advanceTimersByTimeAsync(100);
    expect(h.service.getConnectionStatus('session')).toBe('lost');
    release();
    await expect(sending).rejects.toThrow('LOCAL_AI_DEVICE_DISCONNECTED');
    expect(h.service.getConnectionStatus('session')).toBe('lost');
    expect(h.agent.sendMessage).not.toHaveBeenCalled();
  } finally {
    release();
    await sending?.catch(() => undefined);
    h.service.dispose();
    vi.useRealTimers();
  }
});

it('uses a discovery announcement received before an older missing-model rebind reply', async () => {
  vi.useFakeTimers();
  const h = setup();
  let reject!: (error: unknown) => void;
  const pending = new Promise<{ connected: boolean }>((_resolve, fail) => {
    reject = fail;
  });
  h.rebindSession.mockImplementationOnce(() => pending);
  try {
    await h.service.listSessions('document');
    h.connect('connection');
    await vi.advanceTimersByTimeAsync(1);
    expect(h.rebindSession).toHaveBeenCalledOnce();
    // Discovery is acknowledged while the older API request is still in flight.
    h.connect('connection');
    reject(new ORPCError('AGENT_MODEL_UNAVAILABLE'));
    await vi.advanceTimersByTimeAsync(10);
    expect(h.rebindSession).toHaveBeenCalledTimes(2);
    expect(h.service.getConnectionStatus('session')).toBe('idle');
    expect(h.agent.sendMessage).not.toHaveBeenCalled();
  } finally {
    h.service.dispose();
    vi.useRealTimers();
  }
});
