import { expect, it, vi } from 'vitest';
import type { AgentSessionsStreamItem } from '@repo/api-contracts';
import { createAgentSessionService } from '@/features/agent/application/agentSessionService';
import type { ApiClient } from '@/shared/api/client';

it('shares one captured-origin batch for six timeline readers and retires it with the account', async () => {
  const owner = new AbortController();
  const events = vi.fn();
  const eventsMany = vi.fn(
    async (
      {
        sessions,
      }: { sessions: readonly { sessionId: string; sinceSeq: number }[] },
      { signal }: { signal: AbortSignal },
    ) =>
      (async function* (): AsyncIterable<AgentSessionsStreamItem> {
        for (const { sessionId } of sessions) {
          yield {
            kind: 'event',
            sessionId,
            item: {
              seq: 1,
              turnId: `turn-${sessionId}`,
              sessionPath: [],
              createdAt: '2026-01-01T00:00:00Z',
              payload: {
                kind: 'turn.queued',
                ordinal: 1,
                text: sessionId,
                attachmentIds: [],
              },
            },
          };
          yield {
            kind: 'event',
            sessionId,
            item: { kind: 'caught-up', seq: 1 },
          };
        }
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      })(),
  );
  const api = { agent: { events, eventsMany } } as unknown as Pick<
    ApiClient,
    'agent'
  >;
  const getAuthorization = async () => ({
    credential: 'test',
    credentials: 'omit' as const,
    headers: {},
  });
  const service = createAgentSessionService({
    api,
    captureRequest: () => ({
      api: { ...api },
      signal: owner.signal,
      eventScope: 'same-immutable-origin',
      getAuthorization,
    }),
    getAuthorization,
    uploadBaseUrl: '',
    connectDevice: vi.fn(),
  });
  const sessions = Array.from({ length: 6 }, (_, index) => `chat-${index}`);
  const releases: (() => void)[] = [];
  try {
    for (const sessionId of sessions) {
      service.openReader!('document', sessionId);
      releases.push(service.timelines.subscribe(sessionId, () => undefined));
    }
    await vi.waitFor(() => {
      for (const sessionId of sessions)
        expect(
          service.timelines.getSnapshot(sessionId).timeline.turns[0]?.userText,
        ).toBe(sessionId);
    });
    expect(eventsMany).toHaveBeenCalledOnce();
    expect(eventsMany.mock.calls[0]![0].sessions).toEqual(
      sessions.map((sessionId) => ({ sessionId, sinceSeq: 0 })),
    );
    expect(events).not.toHaveBeenCalled();
    owner.abort();
    expect(eventsMany.mock.calls[0]![1].signal.aborted).toBe(true);
    for (const sessionId of sessions)
      expect(service.timelines.getSnapshot(sessionId).timeline.turns).toEqual(
        [],
      );
  } finally {
    releases.forEach((release) => release());
    service.dispose();
  }
});

it('keeps a healthy batch peer live while a failed reader retries its persisted terminal event', async () => {
  const owner = new AbortController();
  const sendMessage = vi.fn();
  const eventsMany = vi.fn(
    async (
      {
        sessions,
      }: { sessions: readonly { sessionId: string; sinceSeq: number }[] },
      { signal }: { signal: AbortSignal },
    ) =>
      (async function* (): AsyncIterable<AgentSessionsStreamItem> {
        for (const { sessionId, sinceSeq } of sessions) {
          if (sinceSeq === 0)
            yield {
              kind: 'event',
              sessionId,
              item: {
                seq: 1,
                turnId: `turn-${sessionId}`,
                sessionPath: [],
                createdAt: '2026-01-01T00:00:00Z',
                payload: { kind: 'turn.started', ordinal: 1 },
              },
            };
          yield {
            kind: 'event',
            sessionId,
            item: { kind: 'caught-up', seq: Math.max(1, sinceSeq) },
          };
        }
        if (eventsMany.mock.calls.length === 1) {
          yield {
            kind: 'error',
            sessionId: 'failed',
            code: 'INTERNAL_SERVER_ERROR',
          };
          yield {
            kind: 'event',
            sessionId: 'healthy',
            item: {
              seq: 2,
              turnId: 'turn-healthy',
              sessionPath: [],
              createdAt: '2026-01-01T00:00:01Z',
              payload: { kind: 'turn.completed' },
            },
          };
        } else {
          yield {
            kind: 'event',
            sessionId: 'failed',
            item: {
              seq: 2,
              turnId: 'turn-failed',
              sessionPath: [],
              createdAt: '2026-01-01T00:00:01Z',
              payload: { kind: 'turn.completed' },
            },
          };
        }
        await new Promise<void>((resolve) => {
          signal.addEventListener('abort', () => resolve(), { once: true });
          if (signal.aborted) resolve();
        });
      })(),
  );
  const api = { agent: { eventsMany, sendMessage } } as unknown as Pick<
    ApiClient,
    'agent'
  >;
  const getAuthorization = async () => ({
    credential: 'test',
    credentials: 'omit' as const,
    headers: {},
  });
  const service = createAgentSessionService({
    api,
    captureRequest: () => ({
      api,
      signal: owner.signal,
      eventScope: 'same-origin',
      getAuthorization,
    }),
    getAuthorization,
    uploadBaseUrl: '',
    connectDevice: vi.fn(),
    reconnectDelaysMs: [],
  });
  const releases: (() => void)[] = [];
  try {
    for (const sessionId of ['failed', 'healthy']) {
      service.openReader!('document', sessionId);
      releases.push(service.timelines.subscribe(sessionId, () => undefined));
    }
    await vi.waitFor(() => {
      expect(service.timelines.getSnapshot('failed').connection).toBe('lost');
      expect(
        service.timelines.getSnapshot('healthy').timeline.turns[0]?.phase,
      ).toBe('completed');
    });
    expect(
      service.timelines.getSnapshot('failed').timeline.turns[0]?.phase,
    ).toBe('running');
    expect(service.timelines.getSnapshot('healthy').connection).toBe('live');
    expect(eventsMany).toHaveBeenCalledOnce();
    expect(eventsMany.mock.calls[0]![1].signal.aborted).toBe(false);

    await service.retryConnection('failed', 'document');
    await vi.waitFor(() =>
      expect(
        service.timelines.getSnapshot('failed').timeline.turns[0]?.phase,
      ).toBe('completed'),
    );
    expect(eventsMany.mock.calls[1]![0].sessions).toEqual([
      { sessionId: 'healthy', sinceSeq: 2 },
      { sessionId: 'failed', sinceSeq: 1 },
    ]);
    expect(service.timelines.getSnapshot('healthy').connection).toBe('live');
    expect(sendMessage).not.toHaveBeenCalled();
  } finally {
    releases.forEach((release) => release());
    service.dispose();
  }
});
