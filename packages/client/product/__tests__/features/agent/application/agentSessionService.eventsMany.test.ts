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
