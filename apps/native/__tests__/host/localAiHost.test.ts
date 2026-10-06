import { expect, it, vi } from 'vitest';
import { createNativeLocalAiHost } from '../../src/host/localAiHost';

const assignment = {
  fence: {
    assignmentId: 'assignment-1',
    connectionId: 'connection-1',
    generation: 1,
  },
  principalId: 'user-1',
  deviceId: 'device-1',
  offeringId: 'offer-1',
  command: {
    kind: 'session.open' as const,
    workspaceId: 'agent',
    continuity: { kind: 'ephemeral' as const },
    interaction: 'bounded-turn' as const,
  },
};

it('delivers only matching sequenced publications and never exposes provider records', async () => {
  const invoke = vi.fn(
    async (command: string, args?: Record<string, unknown>) => {
      if (command === 'local_ai_execute') {
        const channel = args?.channel as {
          onmessage: (value: unknown) => void;
        };
        channel.onmessage({
          version: 1,
          requestId: args?.requestId,
          sequence: 1,
          payload: {
            kind: 'publication',
            publication: {
              fence: assignment.fence,
              sequence: 1,
              event: { kind: 'bounded-event', event: { kind: 'message.delta', delta: 'answer' } },
            },
          },
        });
        channel.onmessage({
          version: 1,
          requestId: args?.requestId,
          sequence: 2,
          payload: {
            kind: 'publication',
            publication: {
              fence: assignment.fence,
              sequence: 2,
              event: { kind: 'completed', outcome: 'completed' },
            },
          },
        });
      }
      return null;
    },
  );
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  const events = [];
  for await (const event of host.execute(
    assignment,
    new AbortController().signal,
  ))
    events.push(event);
  expect(events.map((event) => event.event.kind)).toEqual([
    'bounded-event',
    'completed',
  ]);
  expect(invoke).toHaveBeenCalledWith(
    'local_ai_execute',
    expect.objectContaining({ assignment, channel: expect.any(Object) }),
  );
});

it('accepts a contiguous receipt replay after an acknowledged prefix', async () => {
  const invoke = vi.fn(
    async (command: string, args?: Record<string, unknown>) => {
      if (command === 'local_ai_execute') {
        const channel = args?.channel as {
          onmessage: (value: unknown) => void;
        };
        for (const [sequence, event] of [
          [2, { kind: 'bounded-event', event: { kind: 'message.delta', delta: 'remaining' } }],
          [3, { kind: 'completed', outcome: 'uncertain' }],
        ] as const) {
          channel.onmessage({
            version: 1,
            requestId: args?.requestId,
            sequence,
            payload: {
              kind: 'publication',
              publication: { fence: assignment.fence, sequence, event },
            },
          });
        }
      }
      return null;
    },
  );
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  const events = [];
  for await (const event of host.execute(
    { ...assignment, settlementOnly: true },
    new AbortController().signal,
  ))
    events.push(event);
  expect(events.map(({ sequence }) => sequence)).toEqual([2, 3]);
});

it('rejects a gap after the first replayed publication', async () => {
  const invoke = vi.fn(
    async (command: string, args?: Record<string, unknown>) => {
      if (command !== 'local_ai_execute') return null;
      const channel = args?.channel as { onmessage: (value: unknown) => void };
      for (const sequence of [2, 4])
        channel.onmessage({
          version: 1,
          requestId: args?.requestId,
          sequence,
          payload: {
            kind: 'publication',
            publication: {
              fence: assignment.fence,
              sequence,
              event: { kind: 'bounded-event', event: { kind: 'message.delta', delta: 'part' } },
            },
          },
        });
      return null;
    },
  );
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  await expect(
    (async () => {
      for await (const _event of host.execute(
        assignment,
        new AbortController().signal,
      )) {
        /* drain */
      }
    })(),
  ).rejects.toThrow('LOCAL_AI_FRAME_ORDER');
});

it('fails closed on a wrong request ID instead of accepting a foreign stream', async () => {
  const invoke = vi.fn(
    async (command: string, args?: Record<string, unknown>) => {
      if (command === 'local_ai_execute') {
        const channel = args?.channel as {
          onmessage: (value: unknown) => void;
        };
        channel.onmessage({
          version: 1,
          requestId: 'foreign',
          sequence: 1,
          payload: {
            kind: 'publication',
            publication: {
              fence: assignment.fence,
              sequence: 1,
              event: { kind: 'completed', outcome: 'completed' },
            },
          },
        });
      }
      return null;
    },
  );
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  await expect(
    (async () => {
      for await (const _event of host.execute(
        assignment,
        new AbortController().signal,
      )) {
        /* drain */
      }
    })(),
  ).rejects.toThrow();
});

it.each(['codex', 'claude'] as const)(
  'prepares managed %s with real progress at the native boundary',
  async (provider) => {
    const updates: unknown[] = [];
    const host = createNativeLocalAiHost(
      async (command, args) => {
        if (command === 'local_ai_prepare_provider') {
          expect(args?.provider).toBe(provider);
          const channel = args?.channel as { onmessage(value: unknown): void };
          channel.onmessage({
            phase: 'downloading',
            receivedBytes: 40,
            totalBytes: 100,
          });
          channel.onmessage({ phase: 'verifying' });
          channel.onmessage({ phase: 'ready' });
        }
        return null;
      },
      (onmessage) => ({ onmessage }),
    );
    await host.prepareProvider!(provider, (progress) => updates.push(progress));
    expect(updates).toEqual([
      { phase: 'downloading', receivedBytes: 40, totalBytes: 100 },
      { phase: 'verifying' },
      { phase: 'ready' },
    ]);
  },
);

it.each(['codex', 'claude'] as const)(
  'cancels abandoned %s login before opening its browser and sends only local auth commands',
  async (provider) => {
    let finish!: (value: unknown) => void;
    const invoke = vi.fn(
      async (_command: string, args?: Record<string, unknown>) => {
        if ((args?.request as { action: string })?.action === 'start')
          return new Promise((resolve) => {
            finish = resolve;
          });
        return { phase: 'cancelled' };
      },
    );
    const open = vi.fn(async () => undefined);
    const host = createNativeLocalAiHost(
      invoke,
      (onmessage) => ({ onmessage }),
      open,
    );
    const controller = new AbortController();
    const running = host.connectProvider!(
      provider,
      { action: 'start', method: 'subscription' },
      controller.signal,
    );
    const rejected = expect(running).rejects.toThrow();
    controller.abort();
    finish({
      phase: 'pending',
      attemptId: 'c9963663-4d78-40e4-b97a-b1d53d35f9b5',
      authUrl:
        provider === 'codex'
          ? 'https://auth.openai.com/authorize?fixture=true'
          : 'https://claude.ai/oauth/authorize?fixture=true',
    });
    await rejected;
    expect(open).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledWith('local_ai_connect_provider', {
      provider,
      request: {
        action: 'cancel',
        attemptId: 'c9963663-4d78-40e4-b97a-b1d53d35f9b5',
      },
    });
  },
);

it('opens the Claude callback through the active host and finishes its subscription connection', async () => {
  vi.useFakeTimers();
  const open = vi.fn(async () => undefined);
  const host = createNativeLocalAiHost(
    async (_command, args) =>
      (args?.request as { action: string }).action === 'start'
        ? {
            phase: 'pending',
            attemptId: 'c9963663-4d78-40e4-b97a-b1d53d35f9b5',
            authUrl: 'https://claude.ai/oauth/authorize?fixture=true',
          }
        : { phase: 'connected', method: 'subscription', accountLabel: null },
    (onmessage) => ({ onmessage }),
    open,
  );
  try {
    const running = host.connectProvider!(
      'claude',
      { action: 'start', method: 'subscription' },
      new AbortController().signal,
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(await running).toEqual({
      phase: 'connected',
      method: 'subscription',
      accountLabel: null,
    });
    expect(open).toHaveBeenCalledWith(
      'https://claude.ai/oauth/authorize?fixture=true',
    );
  } finally {
    vi.useRealTimers();
  }
});
