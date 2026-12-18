import { expect, it, vi } from 'vitest';
import { createNativeLocalAiHost } from '../../src/host/localAiHost';

vi.mock('@tauri-apps/api/core', () => ({
  convertFileSrc: (path: string, protocol: string) =>
    `${protocol}://localhost/${path}`,
}));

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

it('requests the negotiated MCP status shape and forwards an explicit refresh', async () => {
  const list = {
    servers: [
      { id: '123', name: 'fixture', transport: 'remote', state: 'unavailable' },
      {
        id: '456',
        name: 'local',
        transport: 'command',
        state: 'unavailable',
        provider: 'codex',
        groupId: 'abc',
        disabledByProvider: true,
      },
    ],
  };
  const invoke = vi.fn(async () => list);
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  await expect(host.userMcpServers?.()).resolves.toEqual(list);
  await expect(host.userMcpServers?.(undefined, true, 'abc')).resolves.toEqual(
    list,
  );
  expect(invoke.mock.calls).toEqual([
    [
      'local_ai_user_mcp_servers',
      { status: true, providerDetails: true, refresh: false },
    ],
    [
      'local_ai_user_mcp_servers',
      { status: true, providerDetails: true, refresh: true, refreshId: 'abc' },
    ],
  ]);
});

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
              event: {
                kind: 'bounded-event',
                event: { kind: 'message.delta', delta: 'answer' },
              },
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
  )) {
    events.push(event);
    await host.acknowledge(event.fence, event.sequence);
  }
  expect(events.map((event) => event.event.kind)).toEqual([
    'bounded-event',
    'completed',
  ]);
  expect(invoke).toHaveBeenCalledWith(
    'local_ai_execute',
    expect.objectContaining({ assignment, channel: expect.any(Object) }),
  );
  expect(
    invoke.mock.calls.filter(([command]) => command === 'local_ai_cancel'),
  ).toEqual([]);
});

it('accepts a contiguous receipt replay after an acknowledged prefix', async () => {
  const invoke = vi.fn(
    async (command: string, args?: Record<string, unknown>) => {
      if (command === 'local_ai_execute') {
        const channel = args?.channel as {
          onmessage: (value: unknown) => void;
        };
        for (const [sequence, event] of [
          [
            2,
            {
              kind: 'bounded-event',
              event: { kind: 'message.delta', delta: 'remaining' },
            },
          ],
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

it.each(
  (
    [
      'publication-response-lost',
      'helper-ack-failed',
      'consumer-return',
    ] as const
  ).flatMap((failure) =>
    ['bounded-turn', 'native-turn'].map((mode) => ({ failure, mode })),
  ),
)(
  'cancels only the $mode terminal reader when its consumer stops after $failure',
  async ({ failure, mode }) => {
    const ownedAssignment =
      mode === 'bounded-turn'
        ? assignment
        : {
            ...assignment,
            command: {
              kind: 'agent-turn' as const,
              workspaceId: 'agent',
              sessionId: 'session',
              inputId: 'native-input',
              deadlineAtMs: Date.now() + 60_000,
              userContent: [
                { kind: 'text' as const, text: 'Edit the document' },
              ],
              appendInstructions: 'Use Crystal tools',
              model: 'native-model',
              toolSession: {
                url: 'https://api.example.test/agent-turn-tools/turn/mcp',
                bearer: 'turn-token',
              },
            },
          };
    const error = new Error(failure);
    const invoke = vi.fn(
      async (command: string, args?: Record<string, unknown>) => {
        if (command === 'local_ai_execute') {
          const channel = args?.channel as { onmessage(value: unknown): void };
          channel.onmessage({
            version: 1,
            requestId: args?.requestId,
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
        if (command === 'local_ai_acknowledge') throw error;
        return null;
      },
    );
    const host = createNativeLocalAiHost(invoke, (onmessage) => ({
      onmessage,
    }));
    const consume = async () => {
      for await (const publication of host.execute(
        ownedAssignment,
        new AbortController().signal,
      )) {
        if (failure === 'consumer-return') return;
        if (failure === 'publication-response-lost') throw error;
        await host.acknowledge(publication.fence, publication.sequence);
      }
    };

    if (failure === 'consumer-return') await consume();
    else await expect(consume()).rejects.toBe(error);

    expect(
      invoke.mock.calls.filter(([command]) => command === 'local_ai_cancel'),
    ).toEqual([['local_ai_cancel', { fence: assignment.fence }]]);
    expect(
      invoke.mock.calls.filter(
        ([command]) => command === 'local_ai_acknowledge',
      ),
    ).toHaveLength(failure === 'helper-ack-failed' ? 1 : 0);
    expect(invoke).not.toHaveBeenCalledWith('local_ai_dispose');
  },
);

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
  const host = createNativeLocalAiHost(
    async (command, args) => {
      if (command === 'local_ai_execute') {
        const channel = args?.channel as { onmessage(value: unknown): void };
        const publish = (sequence: number, event: unknown) =>
          channel.onmessage({
            version: 1,
            requestId: args?.requestId,
            sequence,
            payload: {
              kind: 'publication',
              publication: { fence: assignment.fence, sequence, event },
            },
          });
        publish(1, {
          kind: 'bounded-event',
          event: { kind: 'message.delta', delta: 'partial' },
        });
        release = () => publish(2, { kind: 'completed', outcome: 'uncertain' });
      }
      return null;
    },
    (onmessage) => ({ onmessage }),
  );
  const controller = new AbortController();
  const iterator = host
    .execute(assignment, controller.signal)
    [Symbol.asyncIterator]();
  expect((await iterator.next()).value?.sequence).toBe(1);
  const reason = new Error('connection retired during publication');
  controller.abort(reason);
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
              event: {
                kind: 'bounded-event',
                event: { kind: 'message.delta', delta: 'part' },
              },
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

it('prepares an ACP agent through the native command and forwards its progress', async () => {
  const updates: unknown[] = [];
  const invoke = vi.fn(
    async (command: string, args?: Record<string, unknown>) => {
      if (command === 'local_ai_prepare_agent') {
        const channel = args?.channel as { onmessage(value: unknown): void };
        channel.onmessage({
          phase: 'downloading',
          receivedBytes: 10,
          totalBytes: 20,
        });
        channel.onmessage({ phase: 'ready' });
      }
      return null;
    },
  );
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  await host.prepareAgent!('acp:gemini', (progress) => updates.push(progress));
  expect(invoke).toHaveBeenCalledWith('local_ai_prepare_agent', {
    agentId: 'acp:gemini',
    channel: expect.anything(),
  });
  expect(updates).toEqual([
    { phase: 'downloading', receivedBytes: 10, totalBytes: 20 },
    { phase: 'ready' },
  ]);
});

it('forwards installation stages without requiring a byte total', async () => {
  const updates: unknown[] = [];
  const host = createNativeLocalAiHost(
    async (_command, args) => {
      const channel = args?.channel as { onmessage(value: unknown): void };
      channel.onmessage({ phase: 'installing' });
      channel.onmessage({ phase: 'verifying' });
      channel.onmessage({ phase: 'ready' });
      return null;
    },
    (onmessage) => ({ onmessage }),
  );
  await host.prepareAgent!('acp:tool', (progress) => updates.push(progress));
  expect(updates).toEqual([
    { phase: 'installing' },
    { phase: 'verifying' },
    { phase: 'ready' },
  ]);
});

it.each(['claude', 'acp:', 'acp:Bad Id'])(
  'rejects %s as an ACP agent before invoking the native command',
  async (agentId) => {
    const invoke = vi.fn(async () => null);
    const host = createNativeLocalAiHost(invoke, (onmessage) => ({
      onmessage,
    }));
    await expect(
      host.prepareAgent!(agentId as `acp:${string}`, () => undefined),
    ).rejects.toThrow('LOCAL_AI_INVALID_AGENT');
    expect(invoke).not.toHaveBeenCalled();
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

const ATTEMPT = 'c9963663-4d78-40e4-b97a-b1d53d35f9b5';

const mcpPending = {
  phase: 'pending',
  attemptId: ATTEMPT,
  authorizationUrl: 'https://auth.example.com/authorize',
};

it('reads and updates MCP preferences independently of the server list', async () => {
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({ disabledIds: [] })
    .mockResolvedValueOnce({ disabledIds: ['ab12'] });
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  await expect(host.userMcpPreferences!()).resolves.toEqual({
    disabledIds: [],
  });
  expect(invoke).toHaveBeenNthCalledWith(
    1,
    'local_ai_user_mcp_preferences',
    undefined,
  );
  const change = { serverId: 'ab12', enabled: false };
  await expect(host.userMcpPreferences!(change)).resolves.toEqual({
    disabledIds: ['ab12'],
  });
  expect(invoke).toHaveBeenNthCalledWith(2, 'local_ai_user_mcp_preferences', {
    change,
  });
});

it('opens an MCP authorization URL once and polls to connected', async () => {
  vi.useFakeTimers();
  try {
    const invoke = vi
      .fn()
      .mockResolvedValueOnce(mcpPending)
      .mockResolvedValueOnce(mcpPending)
      .mockResolvedValueOnce({ phase: 'connected' });
    const open = vi.fn(async () => {});
    const host = createNativeLocalAiHost(
      invoke,
      (onmessage) => ({ onmessage }),
      open,
    );
    const running = host.connectUserMcp!('ab12', new AbortController().signal);
    await vi.advanceTimersByTimeAsync(2000);
    await expect(running).resolves.toBe('connected');
    expect(open).toHaveBeenCalledExactlyOnceWith(mcpPending.authorizationUrl);
    expect(invoke).toHaveBeenCalledTimes(3);
    expect(invoke).toHaveBeenLastCalledWith('local_ai_connect_user_mcp', {
      serverId: 'ab12',
      request: { action: 'status', attemptId: ATTEMPT },
    });
  } finally {
    vi.useRealTimers();
  }
});

it('cancels the MCP sign-in if aborted before the start response', async () => {
  const invoke = vi
    .fn()
    .mockResolvedValueOnce(mcpPending)
    .mockResolvedValueOnce({ phase: 'cancelled' });
  const open = vi.fn(async () => {});
  const host = createNativeLocalAiHost(
    invoke,
    (onmessage) => ({ onmessage }),
    open,
  );
  const abort = new AbortController();
  const running = host.connectUserMcp!('ab12', abort.signal);
  abort.abort();
  await expect(running).resolves.toBe('cancelled');
  expect(open).not.toHaveBeenCalled();
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(invoke).toHaveBeenLastCalledWith('local_ai_connect_user_mcp', {
    serverId: 'ab12',
    request: { action: 'cancel', attemptId: ATTEMPT },
  });
});

it('polls an agent sign-in once a second until it is connected', async () => {
  vi.useFakeTimers();
  try {
    let polls = 0;
    const invoke = vi.fn(
      async (_command: string, args?: Record<string, unknown>) => {
        const request = args?.request as { action: string };
        if (request.action === 'start')
          return { phase: 'pending', attemptId: ATTEMPT };
        polls += 1;
        return polls < 3
          ? { phase: 'pending', attemptId: ATTEMPT }
          : { phase: 'connected' };
      },
    );
    const host = createNativeLocalAiHost(invoke, (onmessage) => ({
      onmessage,
    }));
    const running = host.connectAgent!(
      'acp:gemini',
      'oauth',
      new AbortController().signal,
    );
    await vi.advanceTimersByTimeAsync(3000);
    await expect(running).resolves.toEqual({ phase: 'connected' });
    expect(invoke).toHaveBeenNthCalledWith(1, 'local_ai_connect_agent', {
      agentId: 'acp:gemini',
      request: { action: 'start', methodId: 'oauth' },
    });
    expect(invoke).toHaveBeenLastCalledWith('local_ai_connect_agent', {
      agentId: 'acp:gemini',
      request: { action: 'status', attemptId: ATTEMPT },
    });
    expect(invoke).toHaveBeenCalledTimes(4);
  } finally {
    vi.useRealTimers();
  }
});

it('answers a check without a method directly, without polling', async () => {
  const invoke = vi.fn(async () => ({
    phase: 'not-signed-in',
    loginCommand: 'gemini login',
  }));
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  await expect(
    host.connectAgent!('acp:gemini', undefined, new AbortController().signal),
  ).resolves.toEqual({ phase: 'not-signed-in', loginCommand: 'gemini login' });
  expect(invoke).toHaveBeenCalledExactlyOnceWith('local_ai_connect_agent', {
    agentId: 'acp:gemini',
    request: { action: 'start' },
  });
});

it('sends an agent API key only in the start request, and answers without it', async () => {
  const traces: unknown[] = [];
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(
    (method) =>
      vi.spyOn(console, method).mockImplementation((...args) => {
        traces.push(args);
      }),
  );
  try {
    const invoke = vi.fn(async () => ({ phase: 'connected' }));
    const host = createNativeLocalAiHost(invoke, (onmessage) => ({
      onmessage,
    }));
    const result = await host.connectAgent!(
      'acp:gemini',
      'api',
      new AbortController().signal,
      'k-secret',
    );
    expect(result).toEqual({ phase: 'connected' });
    expect(invoke).toHaveBeenCalledExactlyOnceWith('local_ai_connect_agent', {
      agentId: 'acp:gemini',
      request: { action: 'start', methodId: 'api', apiKey: 'k-secret' },
    });
    expect(JSON.stringify(result)).not.toContain('k-secret');
    expect(JSON.stringify(traces)).not.toContain('k-secret');
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
});

it('never echoes an agent API key into the error of a failed sign-in', async () => {
  const invoke = vi.fn(async () => {
    throw new Error('LOCAL_AI_UNAVAILABLE');
  });
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  const failure = await host.connectAgent!(
    'acp:gemini',
    'api',
    new AbortController().signal,
    'k-secret',
  ).catch((error: unknown) => error);
  expect(String(failure)).not.toContain('k-secret');
  expect(JSON.stringify(failure)).not.toContain('k-secret');
});

it('sends one cancel and rejects with AUTH_CANCELLED when an agent sign-in is aborted', async () => {
  vi.useFakeTimers();
  try {
    const invoke = vi.fn(
      async (_command: string, args?: Record<string, unknown>) =>
        (args?.request as { action: string }).action === 'cancel'
          ? { phase: 'cancelled' }
          : { phase: 'pending', attemptId: ATTEMPT },
    );
    const host = createNativeLocalAiHost(invoke, (onmessage) => ({
      onmessage,
    }));
    const controller = new AbortController();
    const running = host.connectAgent!(
      'acp:gemini',
      'oauth',
      controller.signal,
    );
    const rejected = expect(running).rejects.toThrow('LOCAL_AI_AUTH_CANCELLED');
    await vi.advanceTimersByTimeAsync(1500);
    controller.abort();
    await rejected;
    const cancels = invoke.mock.calls.filter(
      ([, args]) => (args?.request as { action: string }).action === 'cancel',
    );
    expect(cancels).toEqual([
      [
        'local_ai_connect_agent',
        {
          agentId: 'acp:gemini',
          request: { action: 'cancel', attemptId: ATTEMPT },
        },
      ],
    ]);
  } finally {
    vi.useRealTimers();
  }
});

it('gives up on an agent sign-in after eleven minutes with AUTH_TIMEOUT', async () => {
  vi.useFakeTimers();
  try {
    const invoke = vi.fn(async () => ({
      phase: 'pending',
      attemptId: ATTEMPT,
    }));
    const host = createNativeLocalAiHost(invoke, (onmessage) => ({
      onmessage,
    }));
    const running = host.connectAgent!(
      'acp:gemini',
      'oauth',
      new AbortController().signal,
    );
    const rejected = expect(running).rejects.toThrow('LOCAL_AI_AUTH_TIMEOUT');
    await vi.advanceTimersByTimeAsync(11 * 60_000 + 1000);
    await rejected;
  } finally {
    vi.useRealTimers();
  }
});

it('refuses an agent id without the acp prefix before asking the helper', async () => {
  const invoke = vi.fn();
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  await expect(
    host.connectAgent!(
      'gemini' as `acp:${string}`,
      undefined,
      new AbortController().signal,
    ),
  ).rejects.toThrow('LOCAL_AI_INVALID_AGENT');
  expect(invoke).not.toHaveBeenCalled();
});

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

it.each([
  { url: 'http://localhost:5173/', action: 'open' as const },
  {
    url: 'http://localhost:5173/',
    action: 'place_on_canvas' as const,
    element: { selector: 'main' },
    pageId: 'page-1',
  },
])(
  'roundtrips a browser $action across reordered JSON keys without changing publication sequence',
  async (input) => {
    const command = {
      kind: 'browser.execute' as const,
      workspaceId: 'workspace',
      operationId: 'call',
      input,
    };
    const browserAssignment = { ...assignment, command };
    const result =
      input.action === 'open'
        ? {
            result: {
              viewId: command.operationId,
              url: input.url,
              title: 'localhost',
              loading: false,
              visible: false,
            },
            image: { mediaType: 'image/png' as const, base64: 'aGVsbG8=' },
          }
        : {
            result: {
              placed: {
                url: input.url,
                name: 'App',
                pageId: 'page-1',
                rootIds: ['root-1'],
              },
            },
          };
    let respond!: (value: unknown) => void;
    let requestId: unknown;
    const invoke = vi.fn(
      async (name: string, args?: Record<string, unknown>) => {
        if (name === 'local_ai_execute') {
          requestId = args?.requestId;
          const receiver = args?.channel as { onmessage(value: unknown): void };
          respond = receiver.onmessage;
          respond({
            version: 1,
            requestId,
            sequence: 0,
            payload: {
              ...command,
              input: Object.fromEntries(
                Object.entries(input).sort(([left], [right]) =>
                  left.localeCompare(right),
                ),
              ),
              kind: 'browser-request',
              requestToken: 'token',
              fence: assignment.fence,
            },
          });
        } else if (name === 'local_ai_browser_response') {
          expect(args).toEqual({ requestToken: 'token', result, error: null });
          for (const [sequence, event] of [
            [1, { kind: 'browser-result', result }],
            [2, { kind: 'completed', outcome: 'completed' }],
          ] as const)
            respond({
              version: 1,
              requestId,
              sequence,
              payload: {
                kind: 'publication',
                publication: { fence: assignment.fence, sequence, event },
              },
            });
        }
        return null;
      },
    );
    const host = createNativeLocalAiHost(invoke, (onmessage) => ({
      onmessage,
    }));
    await host.bindPrincipal('user-1');
    const unregister = host.registerBrowserWorkspace!(
      'workspace',
      'user-1',
      async () => result,
    );
    try {
      const events = [];
      for await (const event of host.execute(
        browserAssignment,
        new AbortController().signal,
      ))
        events.push(event);
      expect(events.map((event) => event.sequence)).toEqual([1, 2]);
      expect(events[0]?.event).toEqual({ kind: 'browser-result', result });
    } finally {
      unregister();
    }
  },
);

it.each([
  { nextPrincipal: 'user-1', allowed: true },
  { nextPrincipal: 'user-2', allowed: false },
])(
  'keeps browser registrations only usable by their explicit owner after rebind: $nextPrincipal',
  async ({ nextPrincipal, allowed }) => {
    let receive!: (value: unknown) => void;
    let requestId: unknown;
    let browserCalls = 0;
    const ownAssignment = {
      ...assignment,
      principalId: nextPrincipal,
      command: {
        kind: 'browser.execute' as const,
        workspaceId: 'workspace',
        operationId: 'open',
        input: { action: 'open' as const, url: 'https://example.com/' },
      },
    };
    const result = {
      result: {
        viewId: 'open',
        url: 'https://example.com/',
        title: 'example.com',
        loading: false,
      },
    };
    const invoke = async (name: string, args?: Record<string, unknown>) => {
      if (name === 'local_ai_execute') {
        requestId = args?.requestId;
        receive = (args?.channel as { onmessage(value: unknown): void })
          .onmessage;
        receive({
          version: 1,
          requestId,
          sequence: 0,
          payload: {
            ...ownAssignment.command,
            kind: 'browser-request',
            requestToken: 'browser-token',
            fence: ownAssignment.fence,
          },
        });
      } else if (name === 'local_ai_browser_response') {
        const event = args?.error
          ? { kind: 'browser-error', message: args.error }
          : { kind: 'browser-result', result: args?.result };
        receive({
          version: 1,
          requestId,
          sequence: 1,
          payload: {
            kind: 'publication',
            publication: { fence: ownAssignment.fence, sequence: 1, event },
          },
        });
        receive({
          version: 1,
          requestId,
          sequence: 2,
          payload: {
            kind: 'publication',
            publication: {
              fence: ownAssignment.fence,
              sequence: 2,
              event: { kind: 'completed', outcome: 'completed' },
            },
          },
        });
      }
      return null;
    };
    const host = createNativeLocalAiHost(invoke, (onmessage) => ({
      onmessage,
    }));
    await host.bindPrincipal('user-1');
    const unregister = host.registerBrowserWorkspace!(
      'workspace',
      'user-1',
      async () => {
        browserCalls++;
        return result;
      },
    );
    try {
      await host.bindPrincipal(null);
      await host.bindPrincipal(nextPrincipal);
      const events = [];
      for await (const publication of host.execute(
        ownAssignment,
        new AbortController().signal,
      ))
        events.push(publication.event);
      expect(browserCalls).toBe(allowed ? 1 : 0);
      expect(events[0]?.kind).toBe(
        allowed ? 'browser-result' : 'browser-error',
      );
      expect(events.at(-1)).toEqual({
        kind: 'completed',
        outcome: 'completed',
      });
    } finally {
      unregister();
    }
  },
);

it.each(['UNCERTAIN', 'UNAVAILABLE'])(
  'preserves a helper %s error and cancels its owned execution',
  async (code) => {
    const invoke = vi.fn(
      async (name: string, args?: Record<string, unknown>) => {
        if (name === 'local_ai_execute') {
          const receiver = args?.channel as { onmessage(value: unknown): void };
          receiver.onmessage({
            version: 1,
            requestId: args?.requestId,
            sequence: 0,
            payload: { kind: 'error', code },
          });
        }
        return null;
      },
    );
    const host = createNativeLocalAiHost(invoke, (onmessage) => ({
      onmessage,
    }));
    await expect(
      (async () => {
        for await (const _event of host.execute(
          assignment,
          new AbortController().signal,
        )) {
          /* drain */
        }
      })(),
    ).rejects.toThrow(`LOCAL_AI_${code}`);
    expect(invoke).toHaveBeenCalledWith('local_ai_cancel', {
      fence: assignment.fence,
    });
  },
);

it.each([
  { viewport: 'user' as const, target: 'page' as const },
  { viewport: { width: 800, height: 600 }, target: 'page' as const },
  { viewport: { width: 390, height: 844 }, target: { selector: 'main' } },
])(
  'rejects screenshot argument changes at the helper boundary: $viewport $target',
  async (options) => {
    const command = {
      kind: 'browser.execute' as const,
      workspaceId: 'workspace',
      operationId: 'capture',
      input: {
        action: 'screenshot' as const,
        viewId: 'view',
        viewport: { width: 390, height: 844 },
        target: 'page' as const,
      },
    };
    const executeBrowser = vi.fn();
    const invoke = vi.fn(
      async (name: string, args?: Record<string, unknown>) => {
        if (name === 'local_ai_execute') {
          const receiver = args?.channel as { onmessage(value: unknown): void };
          receiver.onmessage({
            version: 1,
            requestId: args?.requestId,
            sequence: 0,
            payload: {
              ...command,
              kind: 'browser-request',
              requestToken: 'token',
              fence: assignment.fence,
              input: { ...command.input, ...options },
            },
          });
        }
        return null;
      },
    );
    const host = createNativeLocalAiHost(invoke, (onmessage) => ({
      onmessage,
    }));
    await host.bindPrincipal('user-1');
    const release = host.registerBrowserWorkspace!(
      'workspace',
      'user-1',
      executeBrowser,
    );
    try {
      await expect(
        (async () => {
          for await (const _event of host.execute(
            { ...assignment, command },
            new AbortController().signal,
          )) {
            /* drain */
          }
        })(),
      ).rejects.toThrow('LOCAL_AI_INVALID_BROWSER_REQUEST');
      expect(executeBrowser).not.toHaveBeenCalled();
    } finally {
      release();
    }
  },
);

it.each([
  { action: 'open' as const, url: 'http://localhost:5175/' },
  {
    action: 'open' as const,
    url: 'http://localhost:5173/',
    viewId: 'another-tab',
  },
  { action: 'list' as const },
])(
  'rejects changed browser arguments $action and cancels without executing them',
  async (changedInput) => {
    const command = {
      kind: 'browser.execute' as const,
      workspaceId: 'workspace',
      operationId: 'call',
      input: { action: 'open' as const, url: 'http://localhost:5173/' },
    };
    const executeBrowser = vi.fn();
    const invoke = vi.fn(
      async (name: string, args?: Record<string, unknown>) => {
        if (name === 'local_ai_execute') {
          const receiver = args?.channel as { onmessage(value: unknown): void };
          receiver.onmessage({
            version: 1,
            requestId: args?.requestId,
            sequence: 0,
            payload: {
              ...command,
              kind: 'browser-request',
              requestToken: 'token',
              fence: assignment.fence,
              input: changedInput,
            },
          });
        }
        return null;
      },
    );
    const host = createNativeLocalAiHost(invoke, (onmessage) => ({
      onmessage,
    }));
    await host.bindPrincipal('user-1');
    const release = host.registerBrowserWorkspace!(
      'workspace',
      'user-1',
      executeBrowser,
    );
    try {
      await expect(
        (async () => {
          for await (const _event of host.execute(
            { ...assignment, command },
            new AbortController().signal,
          )) {
            /* drain */
          }
        })(),
      ).rejects.toThrow('LOCAL_AI_INVALID_BROWSER_REQUEST');
      expect(executeBrowser).not.toHaveBeenCalled();
      expect(invoke).toHaveBeenCalledWith('local_ai_cancel', {
        fence: assignment.fence,
      });
    } finally {
      release();
    }
  },
);

it('returns directory metadata without a preview URL or external-open affordance', async () => {
  const file = {
    deviceId: 'device-1',
    path: '/Users/test/references',
    name: 'references',
    mediaType: 'inode/directory',
    byteLength: 0,
    modifiedAt: 1000,
  };
  const invoke = vi.fn(async (command: string) =>
    command === 'local_ai_file'
      ? {
          file,
          canOpenExternally: false,
        }
      : null,
  );
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  await host.bindPrincipal('user-1');
  expect(
    await host.localFile!({
      action: 'register',
      path: file.path,
      kind: 'directory',
    }),
  ).toEqual(file);
});

it('retains ordinary file preview tokens and native-open metadata', async () => {
  const file = {
    deviceId: 'device-1',
    path: '/Users/test/reference.png',
    name: 'reference.png',
    mediaType: 'image/png',
    byteLength: 100,
    modifiedAt: 1000,
  };
  const token = '00000000-0000-4000-8000-000000000000';
  const invoke = vi.fn(async (command: string) =>
    command === 'local_ai_file'
      ? { file, token, canOpenExternally: true }
      : null,
  );
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  await host.bindPrincipal('user-1');
  expect(
    await host.localFile!({ action: 'register', path: file.path }),
  ).toEqual({
    ...file,
    previewUrl: `crystal-file://localhost/${token}?mtime=1000`,
    canOpenExternally: true,
  });
});

it('delivers the current setup issues, then every change, and retries on request', async () => {
  const space = {
    component: 'node',
    kind: 'insufficient-space',
    shortfallBytes: 1024,
  };
  let changed: ((issues: unknown) => void) | undefined;
  const invoke = vi.fn(async (command: string) => {
    if (command === 'local_ai_setup_issues')
      return {
        issues: [space],
        spaceShortfallBytes: 1024,
        installingPercent: null,
      };
    if (command === 'local_ai_retry_setup')
      return {
        issues: [space],
        spaceShortfallBytes: 1024,
        installingPercent: null,
      };
    if (command === 'local_ai_resume_setup') return null;
    throw new Error(`unexpected ${command}`);
  });
  const stop = vi.fn();
  const host = createNativeLocalAiHost(
    invoke,
    () => ({ onmessage: () => {} }),
    undefined,
    undefined,
    async (listener) => {
      changed = listener;
      return stop;
    },
  );
  const listener = vi.fn();
  const unsubscribe = await host.onSetupIssues!(listener);
  expect(listener).toHaveBeenLastCalledWith({
    issues: [space],
    spaceShortfallBytes: 1024,
    installingPercent: null,
  });
  changed!({ issues: [], spaceShortfallBytes: 0, installingPercent: 40 });
  expect(listener).toHaveBeenLastCalledWith({
    issues: [],
    spaceShortfallBytes: 0,
    installingPercent: 40,
  });
  expect(() => changed!({ issues: [{ component: 'node' }] })).toThrow();
  await expect(host.retrySetup!()).resolves.toEqual({
    issues: [space],
    spaceShortfallBytes: 1024,
    installingPercent: null,
  });
  expect(invoke).toHaveBeenCalledWith('local_ai_retry_setup', {});
  host.resumeSetup!('online');
  expect(invoke).toHaveBeenCalledWith('local_ai_resume_setup', {
    cause: 'online',
  });
  unsubscribe();
  expect(stop).toHaveBeenCalledOnce();
});

it('reads the agent catalog from the helper and validates it', async () => {
  const catalog = {
    registry: 'current',
    agents: [{ id: 'acp:gemini', displayName: 'Gemini CLI', tier: 'popular' }],
  };
  const invoke = vi.fn(async (command: string) =>
    command === 'local_ai_agent_catalog' ? catalog : undefined,
  );
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  await expect(host.agentCatalog!()).resolves.toEqual(catalog);
  invoke.mockResolvedValueOnce({
    registry: 'current',
    agents: [{ id: 'gemini', displayName: 'Gemini', tier: 'other' }],
  });
  await expect(host.agentCatalog!()).rejects.toThrow();
  await host.dispose();
  await expect(host.agentCatalog!()).rejects.toThrow('LOCAL_AI_DISPOSED');
});
