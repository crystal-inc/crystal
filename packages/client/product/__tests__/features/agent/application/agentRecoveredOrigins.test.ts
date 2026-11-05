import { expect, it, vi } from 'vitest';
import type { AgentSessionEvent } from '@repo/api-contracts';
import {
  createAgentSessionService,
  type AgentRequestCapture,
} from '@/features/agent/application/agentSessionService';
import { fakeAgentEventsMany } from '../_agentEventsMany';

it.each(['reader-reset', 'account-retirement'] as const)(
  'a noncooperative old stream cannot bind or publish after %s',
  async (kind) => {
    let release!: (event: AgentSessionEvent) => void;
    const late = new Promise<AgentSessionEvent>((resolve) => {
      release = resolve;
    });
    const scope = new AbortController();
    let opens = 0;
    let delivered = false;
    const cancelTurn = vi.fn();
    const agent = {
      cancelTurn,
      eventsMany: fakeAgentEventsMany(
        async (_value: unknown, { signal }: { signal: AbortSignal }) =>
          ++opens === 1
            ? (async function* () {
                const event = await late;
                delivered = true;
                yield event;
              })()
            : (async function* () {
                await new Promise((resolve) =>
                  signal.addEventListener('abort', resolve, { once: true }),
                );
                yield* [];
              })(),
      ),
    };
    const request: AgentRequestCapture = {
      api: { agent } as unknown as AgentRequestCapture['api'],
      getAuthorization: async () => ({
        credential: 'token',
        credentials: 'omit',
        headers: {},
      }),
      signal: scope.signal,
    };
    const service = createAgentSessionService({
      api: request.api,
      captureRequest: () => ({ ...request }),
      uploadBaseUrl: 'https://api.test',
      getAuthorization: request.getAuthorization,
      connectDevice: vi.fn(),
    });
    service.openReader!('document', 'chat');
    const stop = service.timelines.subscribe('chat', () => {});
    await vi.waitFor(() => expect(opens).toBe(1));
    if (kind === 'reader-reset') service.openReader!('document', 'chat');
    else scope.abort();
    release({
      seq: 1,
      turnId: 'late-turn',
      sessionPath: [],
      createdAt: '2026-01-01T00:00:00Z',
      payload: {
        kind: 'turn.queued',
        ordinal: 1,
        text: 'late',
        attachmentIds: [],
      },
    });
    await vi.waitFor(() => expect(delivered).toBe(true));
    await expect(service.cancelTurn('late-turn')).rejects.toThrow(
      'origin is unavailable',
    );
    expect(cancelTurn).not.toHaveBeenCalled();
    expect(service.timelines.getSnapshot('chat').timeline.turns).toEqual([]);
    stop();
    service.dispose();
  },
);
