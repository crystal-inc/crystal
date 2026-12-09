import { ORPCError } from '@orpc/client';
import {
  agentTurnIdFromModelInputId,
  LOCAL_AI_BACKGROUND_PREVIEW,
  LOCAL_AI_LONG_NATIVE_INPUT,
  LocalAiConnectInputSchema,
  type LocalAiConnectInput,
} from '@repo/api-contracts';
import { afterEach, expect, it, vi } from 'vitest';
import type { LocalAiHost } from '@/platform';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import type { ApiClient } from '@/shared/api/client';
import { createLocalAiConnection } from '@/features/ai-agent/localAiConnection';

afterEach(() => vi.restoreAllMocks());

const preview = { backgroundPreview: LOCAL_AI_BACKGROUND_PREVIEW };
const longInput = { longNativeInput: LOCAL_AI_LONG_NATIVE_INPUT };

it.each([
  { server: 'released', advertised: {}, attempts: [{}] },
  { server: 'preview-only', advertised: preview, attempts: [preview] },
  {
    server: 'preview-only',
    advertised: { ...preview, longNativeInput: 'long-native-input.v2' },
    attempts: [preview],
  },
  { server: 'current', advertised: longInput, attempts: [longInput] },
  {
    server: 'current',
    advertised: { ...preview, ...longInput },
    attempts: [{ ...preview, ...longInput }],
  },
  {
    server: 'released',
    advertised: { ...preview, ...longInput },
    attempts: [{ ...preview, ...longInput }, {}],
  },
])(
  'negotiates local capabilities with a $server server advertising $advertised',
  async ({ advertised, server, attempts }) => {
    const inputSchema =
      server === 'released'
        ? LocalAiConnectInputSchema.omit({
            backgroundPreview: true,
            longNativeInput: true,
          })
        : server === 'preview-only'
          ? LocalAiConnectInputSchema.omit({ longNativeInput: true })
          : LocalAiConnectInputSchema;
    const bytes = btoa(
      JSON.stringify({
        purpose: 'crystal.local-ai.device.v1',
        ...advertised,
      }),
    );
    const signDeviceChallenge = vi.fn(async () => 'signature');
    const host = {
      bindPrincipal: async () => undefined,
      deviceId: async () => 'device',
      publicKey: async () => 'key',
      signDeviceChallenge,
    } as unknown as LocalAiHost;
    const session = {
      getSnapshot: () => ({
        status: 'authenticated',
        principal: { userId: 'user', sessionId: 'session' },
      }),
    } as unknown as BrowserAuthSession;
    const connect = vi.fn(async function* (input: LocalAiConnectInput) {
      if (!inputSchema.safeParse(input).success)
        throw new ORPCError('BAD_REQUEST');
      yield { kind: 'connected', connectionId: 'connection', generation: 1 };
    });
    const api = {
      localAi: {
        deviceChallenge: async () => ({
          challengeId: 'challenge',
          bytes,
          expiresAtMs: 1,
        }),
        connect,
      },
    } as unknown as ApiClient;
    const connection = createLocalAiConnection({ host, session, api });
    await expect(connection.start()).resolves.toEqual({
      deviceId: 'device',
      connectionId: 'connection',
    });
    expect(
      connect.mock.calls.map(([input]) => ({
        ...(input.backgroundPreview && {
          backgroundPreview: input.backgroundPreview,
        }),
        ...(input.longNativeInput && {
          longNativeInput: input.longNativeInput,
        }),
      })),
    ).toEqual(attempts);
    expect(signDeviceChallenge).toHaveBeenCalledExactlyOnceWith(bytes);
    await connection.dispose();
  },
);

it.each([
  { failure: null, code: null, reportFailure: false },
  {
    failure: 'LOCAL_AI_INVALID_BROWSER_REQUEST',
    code: 'LOCAL_AI_INVALID_BROWSER_REQUEST',
    reportFailure: false,
  },
  {
    failure: 'Provider error containing private payload',
    code: 'LOCAL_AI_EXECUTION_FAILED',
    reportFailure: false,
  },
  {
    failure: 'LOCAL_AI_UNAVAILABLE',
    code: 'LOCAL_AI_UNAVAILABLE',
    reportFailure: true,
  },
])(
  'claims once, acknowledges only receipted results, reports $code, and retires on disposal',
  async ({ failure, code, reportFailure }) => {
    const report = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const assignment = {
      fence: {
        assignmentId: 'assignment',
        connectionId: 'connection',
        generation: 1,
      },
      principalId: 'user',
      deviceId: 'device',
      offeringId: 'device:codex:x',
      command: { kind: 'session.close', sessionHandle: 'session-handle' },
    } as const;
    const publication = {
      fence: assignment.fence,
      sequence: 1,
      event: { kind: 'completed', outcome: 'completed' },
    } as const;
    const order: string[] = [];
    let releaseAssignment!: () => void;
    const assignmentGate = new Promise<void>((resolve) => {
      releaseAssignment = resolve;
    });
    let releaseReceipt!: () => void;
    const receiptGate = new Promise<void>((resolve) => {
      releaseReceipt = resolve;
    });
    const onDisconnected = vi.fn();
    const executionFailed = vi.fn(async () => {
      if (reportFailure) throw new TypeError('fetch failed');
      return { stage: 'uncertain', lastSequence: 0 };
    });
    const execute = vi.fn(async function* () {
      order.push('execute');
      if (failure) throw new Error(failure);
      yield publication;
    });
    const bindPrincipal = vi.fn(async (value: string | null) => {
      order.push(`bind:${value}`);
    });
    const acknowledge = vi.fn(async () => {
      order.push('ack');
    });
    const host = {
      bindPrincipal,
      deviceId: async () => 'device',
      publicKey: async () => 'key',
      signDeviceChallenge: async () => 'signature',
      discover: async () => ({ models: [], diagnostics: [] }),
      execute,
      acknowledge,
    } as unknown as LocalAiHost;
    expect('onCanvasRequest' in host).toBe(false);
    const session = {
      getSnapshot: () => ({
        status: 'authenticated',
        principal: { userId: 'user', sessionId: 'session' },
      }),
    } as unknown as BrowserAuthSession;
    const claim = vi.fn(async () => {
      order.push('claim');
      return { stage: 'accepted', lastSequence: 0 };
    });
    const started = vi.fn(async () => {
      order.push('started');
      return { stage: 'started', lastSequence: 0 };
    });
    const publish = vi.fn(async () => {
      order.push('publish');
      await receiptGate;
      order.push('receipt');
      return { lastSequence: 1 };
    });
    const api = {
      localAi: {
        executionFailed,
        deviceChallenge: async () => ({
          challengeId: 'challenge',
          bytes: 'bytes',
          expiresAtMs: 1,
        }),
        connect: async (_input: unknown, options: { signal: AbortSignal }) =>
          (async function* () {
            yield {
              kind: 'connected',
              connectionId: 'connection',
              generation: 1,
            };
            await assignmentGate;
            yield { kind: 'assignment', assignment };
            yield { kind: 'assignment', assignment };
            await new Promise<void>((resolve) =>
              options.signal.addEventListener('abort', () => resolve(), {
                once: true,
              }),
            );
          })(),
        claim,
        started,
        publish,
      },
    } as unknown as ApiClient;
    const connection = createLocalAiConnection({
      host,
      session,
      api,
      onDisconnected,
    });
    expect(await connection.start()).toEqual({
      deviceId: 'device',
      connectionId: 'connection',
    });
    expect(await connection.start()).toEqual(connection.current());
    releaseAssignment();
    if (failure) {
      await vi.waitFor(() =>
        expect(report).toHaveBeenCalledWith('Local AI assignment failed', {
          assignmentId: 'assignment',
          command: 'session.close',
          code,
        }),
      );
      expect(execute).toHaveBeenCalledOnce();
      expect(publish).not.toHaveBeenCalled();
      expect(acknowledge).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(executionFailed).toHaveBeenCalledOnce());
      if (reportFailure) {
        await vi.waitFor(() => expect(connection.current()).toBeNull());
        expect(onDisconnected).toHaveBeenCalledOnce();
      } else {
        expect(connection.current()).not.toBeNull();
        expect(onDisconnected).not.toHaveBeenCalled();
      }
      await connection.dispose();
      expect(bindPrincipal).toHaveBeenCalledWith(null);
      return;
    }
    await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
    expect(acknowledge).not.toHaveBeenCalled();
    releaseReceipt();
    await vi.waitFor(() => expect(acknowledge).toHaveBeenCalledOnce());
    expect(execute).toHaveBeenCalledOnce();
    expect(order).toEqual([
      'bind:user',
      'claim',
      'started',
      'execute',
      'publish',
      'receipt',
      'ack',
    ]);
    await connection.dispose();
    expect(bindPrincipal).toHaveBeenCalledWith(null);
  },
);

it('leaves the helper unbound when disposal races with an in-progress bind', async () => {
  let releaseBind!: () => void;
  const bindGate = new Promise<void>((resolve) => {
    releaseBind = resolve;
  });
  const order: Array<string | null> = [];
  const bindPrincipal = vi.fn(async (value: string | null) => {
    if (value !== null) await bindGate;
    order.push(value);
  });
  const host = {
    bindPrincipal,
    deviceId: async () => 'device',
    publicKey: async () => 'key',
    signDeviceChallenge: async () => 'signature',
    discover: async () => ({ models: [], diagnostics: [] }),
  } as unknown as LocalAiHost;
  const session = {
    getSnapshot: () => ({
      status: 'authenticated',
      principal: { userId: 'user', sessionId: 'session' },
    }),
  } as unknown as BrowserAuthSession;
  const api = {
    localAi: {
      deviceChallenge: async () => ({
        challengeId: 'challenge',
        bytes: 'bytes',
        expiresAtMs: 1,
      }),
    },
  } as unknown as ApiClient;
  const connection = createLocalAiConnection({ host, session, api });
  const starting = connection.start().catch(() => undefined);
  const disposal = connection.dispose();
  releaseBind();
  await Promise.all([starting, disposal]);
  expect(order.at(-1)).toBeNull();
});

it('aborts a rejected connection handshake before another start can reuse the helper', async () => {
  const handshake = { signal: null as AbortSignal | null };
  const host = {
    bindPrincipal: async () => undefined,
    deviceId: async () => 'device',
    publicKey: async () => 'key',
    signDeviceChallenge: async () => 'signature',
    discover: async () => ({ models: [], diagnostics: [] }),
  } as unknown as LocalAiHost;
  const session = {
    getSnapshot: () => ({
      status: 'authenticated',
      principal: { userId: 'user', sessionId: 'session' },
    }),
  } as unknown as BrowserAuthSession;
  const api = {
    localAi: {
      deviceChallenge: async () => ({
        challengeId: 'challenge',
        bytes: 'bytes',
        expiresAtMs: 1,
      }),
      connect: async (_input: unknown, options: { signal: AbortSignal }) => {
        handshake.signal = options.signal;
        return {
          [Symbol.asyncIterator]: () => ({
            next: async () => {
              throw new Error('CONNECTION_REJECTED');
            },
          }),
        };
      },
    },
  } as unknown as ApiClient;
  const connection = createLocalAiConnection({ host, session, api });
  await expect(connection.start()).rejects.toThrow('CONNECTION_REJECTED');
  expect(handshake.signal?.aborted).toBe(true);
  await connection.dispose();
});

it('disposes a live connection whose stream ignores the abort signal, and closes that stream', async () => {
  // WebKit leaves a read on an aborted streaming response pending: the
  // connection must stop on its own signal rather than wait for the transport.
  const closeStream = vi.fn(async () => ({
    done: true as const,
    value: undefined,
  }));
  let frames = 0;
  const host = {
    bindPrincipal: async () => undefined,
    deviceId: async () => 'device',
    publicKey: async () => 'key',
    signDeviceChallenge: async () => 'signature',
  } as unknown as LocalAiHost;
  const session = {
    getSnapshot: () => ({
      status: 'authenticated',
      principal: { userId: 'user', sessionId: 'session' },
    }),
  } as unknown as BrowserAuthSession;
  const api = {
    localAi: {
      deviceChallenge: async () => ({
        challengeId: 'challenge',
        bytes: 'bytes',
        expiresAtMs: 1,
      }),
      connect: async () => ({
        [Symbol.asyncIterator]: () => ({
          next: () =>
            frames++ === 0
              ? Promise.resolve({
                  done: false,
                  value: {
                    kind: 'connected',
                    connectionId: 'connection',
                    generation: 1,
                  },
                })
              : new Promise(() => undefined),
          return: closeStream,
        }),
      }),
    },
  } as unknown as ApiClient;
  const connection = createLocalAiConnection({ host, session, api });
  await connection.start();
  await vi.waitFor(() => expect(frames).toBe(2));

  await expect(
    Promise.race([
      connection.dispose().then(() => 'disposed'),
      new Promise((resolve) => setTimeout(() => resolve('hung'), 200)),
    ]),
  ).resolves.toBe('disposed');
  expect(closeStream).toHaveBeenCalledOnce();
});

it('skips only the stopped turn before claim or start while unrelated assignments and settlement continue', async () => {
  const pendingStops = new Set(['stopped-turn']);
  const assignment = (
    id: string,
    hostTurnId: string,
    settlementOnly = false,
  ) => ({
    fence: { assignmentId: id, connectionId: 'connection', generation: 1 },
    principalId: 'user',
    deviceId: 'device',
    offeringId: 'device:codex:model',
    ...(settlementOnly ? { settlementOnly: true } : {}),
    command: {
      kind: 'session.run-turn',
      sessionHandle: `session-${hostTurnId}`,
      turn: {
        requestId: `host:${hostTurnId}:step:0`,
        messages: [{ role: 'user', content: 'Do remaining work' }],
        params: { maxTokens: 100 },
        executionProfile: { timeoutMs: 1000 },
        output: { kind: 'text' },
      },
    },
  });
  const claim = vi.fn(async () => ({ stage: 'accepted', lastSequence: 0 }));
  const started = vi.fn(async () => ({ stage: 'started', lastSequence: 0 }));
  const execute = vi.fn(async function* (input: {
    fence: { assignmentId: string; connectionId: string; generation: number };
  }) {
    yield {
      fence: input.fence,
      sequence: 1,
      event: { kind: 'completed', outcome: 'completed' },
    };
  });
  const host = {
    bindPrincipal: async () => undefined,
    deviceId: async () => 'device',
    publicKey: async () => 'key',
    signDeviceChallenge: async () => 'signature',
    execute,
    acknowledge: async () => undefined,
  } as unknown as LocalAiHost;
  const session = {
    getSnapshot: () => ({
      status: 'authenticated',
      principal: { userId: 'user', sessionId: 'session' },
    }),
  } as unknown as BrowserAuthSession;
  const api = {
    localAi: {
      deviceChallenge: async () => ({
        challengeId: 'challenge',
        bytes: 'bytes',
        expiresAtMs: 1,
      }),
      claim,
      started,
      publish: async () => ({ lastSequence: 1 }),
      connect: async (_input: unknown, { signal }: { signal: AbortSignal }) =>
        (async function* () {
          yield {
            kind: 'connected',
            connectionId: 'connection',
            generation: 1,
          };
          yield {
            kind: 'assignment',
            assignment: assignment('stopped', 'stopped-turn'),
          };
          yield {
            kind: 'assignment',
            assignment: assignment('unrelated', 'other-turn'),
          };
          yield {
            kind: 'assignment',
            assignment: assignment('settlement', 'stopped-turn', true),
          };
          await new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          );
        })(),
    },
  } as unknown as ApiClient;
  const connection = createLocalAiConnection({
    host,
    session,
    api,
    beforeAssignment: (assignment) => {
      if (assignment.command.kind !== 'session.run-turn') return true;
      const turnId = agentTurnIdFromModelInputId(
        assignment.command.turn.requestId,
      );
      return turnId === null || !pendingStops.has(turnId);
    },
  });
  try {
    await connection.start();
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
    expect(claim).toHaveBeenCalledOnce();
    expect(started).toHaveBeenCalledOnce();
    expect(
      execute.mock.calls.map(([input]) => input.fence.assignmentId),
    ).toEqual(['unrelated', 'settlement']);
    expect(pendingStops.has('stopped-turn')).toBe(true);
  } finally {
    await connection.dispose();
  }
});
