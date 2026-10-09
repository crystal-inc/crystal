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

it.each(['no-terminal-frame', 'cancel-unavailable'] as const)(
  'releases a pending publication on connection abort when the helper has %s',
  async (mode) => {
    let started!: () => void;
    const executing = new Promise<void>((resolve) => {
      started = resolve;
    });
    let release!: () => void;
    const host = createNativeLocalAiHost(
      async (command, args) => {
        if (command === 'local_ai_execute') {
          const channel = args?.channel as { onmessage(value: unknown): void };
          release = () =>
            channel.onmessage({
              version: 1,
              requestId: args?.requestId,
              sequence: 1,
              payload: {
                kind: 'publication',
                publication: {
                  fence: assignment.fence,
                  sequence: 1,
                  event: { kind: 'completed', outcome: 'uncertain' },
                },
              },
            });
          started();
        }
        if (command === 'local_ai_cancel' && mode === 'cancel-unavailable')
          throw new Error('helper down');
        return null;
      },
      (onmessage) => ({ onmessage }),
    );
    const controller = new AbortController();
    const reason = new Error('connection retired');
    const iterator = host
      .execute(assignment, controller.signal)
      [Symbol.asyncIterator]();
    let outcome: 'pending' | 'resolved' | 'rejected' = 'pending';
    let error: unknown;
    const next = iterator.next().then(
      () => {
        outcome = 'resolved';
      },
      (cause: unknown) => {
        outcome = 'rejected';
        error = cause;
      },
    );
    await executing;
    controller.abort(reason);
    try {
      await vi.waitFor(() => expect(outcome).toBe('rejected'));
      expect(error).toBe(reason);
    } finally {
      release();
      await next;
      await iterator.return?.();
    }
  },
);

it('releases the reader when connection abort occurs while a publication is being consumed', async () => {
  let release!: () => void;
  const host = createNativeLocalAiHost(async (command, args) => {
    if (command === 'local_ai_execute') {
      const channel = args?.channel as { onmessage(value: unknown): void };
      const publish = (sequence: number, event: unknown) => channel.onmessage({
        version: 1, requestId: args?.requestId, sequence,
        payload: { kind: 'publication', publication: { fence: assignment.fence, sequence, event } },
      });
      publish(1, { kind: 'bounded-event', event: { kind: 'message.delta', delta: 'partial' } });
      release = () => publish(2, { kind: 'completed', outcome: 'uncertain' });
    }
    return null;
  }, (onmessage) => ({ onmessage }));
  const controller = new AbortController();
  const iterator = host.execute(assignment, controller.signal)[Symbol.asyncIterator]();
  expect((await iterator.next()).value?.sequence).toBe(1);
  const reason = new Error('connection retired during publication');
  controller.abort(reason);
  let outcome: 'pending' | 'resolved' | 'rejected' = 'pending';
  let error: unknown;
  const next = iterator.next().then(() => { outcome = 'resolved'; }, (cause: unknown) => { outcome = 'rejected'; error = cause; });
  try {
    await vi.waitFor(() => expect(outcome).toBe('rejected'));
    expect(error).toBe(reason);
  } finally {
    release();
    await next;
    await iterator.return?.();
  }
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

it.each([
  'https://claude.ai/new-sign-in?fixture=true',
  'https://claude.com/cai/oauth/authorize?fixture=true',
])(
  'opens the trusted CLI callback through the active host: %s',
  async (authUrl) => {
    vi.useFakeTimers();
    let finishOpening!: () => void;
    const open = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishOpening = resolve;
        }),
    );
    const onBrowserOpened = vi.fn();
    const host = createNativeLocalAiHost(
      async (_command, args) =>
        (args?.request as { action: string }).action === 'start'
          ? {
              phase: 'pending',
              attemptId: 'c9963663-4d78-40e4-b97a-b1d53d35f9b5',
              authUrl,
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
        onBrowserOpened,
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(open).toHaveBeenCalledWith(authUrl);
      expect(onBrowserOpened).not.toHaveBeenCalled();
      finishOpening();
      await vi.advanceTimersByTimeAsync(1000);
      expect(await running).toEqual({
        phase: 'connected',
        method: 'subscription',
        accountLabel: null,
      });
      expect(onBrowserOpened).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  },
);

it.each([
  'https://claude.com.evil.test/cai/oauth/authorize',
  'https://login.claude.com/cai/oauth/authorize',
  'https://claude.com:8443/cai/oauth/authorize',
  'https://user@claude.com/cai/oauth/authorize',
  'http://claude.com/cai/oauth/authorize',
])(
  'never opens an invalid Claude authorization address: %s',
  async (authUrl) => {
    const open = vi.fn(async () => undefined);
    const host = createNativeLocalAiHost(
      async () => ({
        phase: 'pending',
        attemptId: 'c9963663-4d78-40e4-b97a-b1d53d35f9b5',
        authUrl,
      }),
      (onmessage) => ({ onmessage }),
      open,
    );
    await expect(
      host.connectProvider!(
        'claude',
        { action: 'start', method: 'subscription' },
        new AbortController().signal,
      ),
    ).rejects.toThrow('AUTH_INVALID_URL');
    expect(open).not.toHaveBeenCalled();
  },
);

it('reports browser-open failure without announcing a successful browser handoff', async () => {
  const onBrowserOpened = vi.fn();
  const host = createNativeLocalAiHost(
    async () => ({
      phase: 'pending',
      attemptId: 'c9963663-4d78-40e4-b97a-b1d53d35f9b5',
      authUrl: 'https://claude.com/cai/oauth/authorize?fixture=true',
    }),
    (onmessage) => ({ onmessage }),
    async () => {
      throw new Error('opener failed');
    },
  );
  await expect(
    host.connectProvider!(
      'claude',
      { action: 'start', method: 'subscription' },
      new AbortController().signal,
      onBrowserOpened,
    ),
  ).rejects.toThrow('AUTH_BROWSER_UNAVAILABLE');
  expect(onBrowserOpened).not.toHaveBeenCalled();
});

it('forwards verified tool readiness and cleans up a subscription that resolves after disposal', async () => {
  let ready: (() => void) | undefined;
  let finish!: (stop: () => void) => void;
  const registration = new Promise<() => void>((resolve) => {
    finish = resolve;
  });
  const stop = vi.fn();
  const host = createNativeLocalAiHost(
    async () => undefined,
    (onmessage) => ({ onmessage }),
    async () => undefined,
    async (listener) => {
      ready = listener;
      return registration;
    },
  );
  const listener = vi.fn();
  const subscribing = host.onProviderToolsReady!(listener);
  ready?.();
  expect(listener).toHaveBeenCalledOnce();
  await host.dispose();
  ready?.();
  expect(listener).toHaveBeenCalledOnce();
  finish(stop);
  await expect(subscribing).rejects.toThrow('LOCAL_AI_DISPOSED');
  expect(stop).toHaveBeenCalledOnce();
});
