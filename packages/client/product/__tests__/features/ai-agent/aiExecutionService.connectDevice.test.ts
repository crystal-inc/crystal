import { describe, expect, it, vi } from 'vitest';
import type { LocalAiHost } from '@/platform';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import type { ApiClient } from '@/shared/api/client';
import { createAiExecutionService } from '@/features/ai-agent/aiExecutionService';

const session = {
  getSnapshot: () => ({
    status: 'authenticated',
    principal: { userId: 'user', sessionId: 'session' },
  }),
  requireRequestAuthorization: () => ({ credential: 'token' }),
  subscribe: () => () => undefined,
} as unknown as BrowserAuthSession;

describe('connectDevice', () => {
  it('reports device-required without a local host', async () => {
    const service = createAiExecutionService({ session, api: {} as ApiClient });
    await expect(service.connectDevice()).resolves.toEqual({
      kind: 'unavailable',
      diagnostic: {
        code: 'agent.device-required',
        message: 'Local AI requires the macOS app.',
      },
    });
    await service.dispose();
  });

  it('reports device-disconnected when the connection cannot start', async () => {
    const host = {
      bindPrincipal: async () => undefined,
      deviceId: async () => {
        throw new Error('helper down');
      },
      publicKey: async () => 'key',
      signDeviceChallenge: async () => 'signature',
      discover: async () => ({ models: [], diagnostics: [] }),
      onCanvasRequest: () => () => undefined,
    } as unknown as LocalAiHost;
    const service = createAiExecutionService({
      localHost: () => host,
      session,
      api: {} as ApiClient,
    });
    await expect(service.connectDevice()).resolves.toEqual({
      kind: 'unavailable',
      diagnostic: {
        code: 'agent.device-disconnected',
        message: 'Local AI is unavailable on this device.',
      },
    });
    await service.dispose();
  });

  it('reconnects automatically when the device stream closes', async () => {
    let releaseFirst!: () => void;
    const firstClosed = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let connections = 0;
    const host = {
      bindPrincipal: async () => undefined,
      deviceId: async () => 'device',
      publicKey: async () => 'key',
      signDeviceChallenge: async () => 'signature',
      discover: async () => ({ models: [], diagnostics: [] }),
    } as unknown as LocalAiHost;
    const api = {
      localAi: {
        deviceChallenge: async () => ({
          challengeId: 'challenge',
          bytes: 'bytes',
          expiresAtMs: 1,
        }),
        connect: async (_input: unknown, options: { signal: AbortSignal }) => {
          const number = ++connections;
          return (async function* () {
            yield {
              kind: 'connected',
              connectionId: `connection-${number}`,
              generation: number,
            };
            if (number === 1) await firstClosed;
            else
              await new Promise<void>((resolve) =>
                options.signal.addEventListener('abort', () => resolve(), {
                  once: true,
                }),
              );
          })();
        },
      },
    } as unknown as ApiClient;
    const service = createAiExecutionService({
      localHost: () => host,
      session,
      api,
      reconnectDelaysMs: [1],
    });
    const connected = vi.fn();
    service.subscribeConnected(connected);
    expect(await service.connectDevice()).toMatchObject({
      kind: 'connected',
      connectionId: 'connection-1',
    });
    releaseFirst();
    await vi.waitFor(() =>
      expect(connected).toHaveBeenCalledWith({
        kind: 'connected',
        deviceId: 'device',
        connectionId: 'connection-2',
      }),
    );
    expect(connections).toBe(2);
    await service.dispose();
  });

  it('keeps the device connection and helper when the same session rotates its credential', async () => {
    let credential = 'first';
    let authChanged!: () => void;
    const rotatingSession = {
      getSnapshot: session.getSnapshot,
      requireRequestAuthorization: () => ({ credential }),
      subscribe: (listener: () => void) => {
        authChanged = listener;
        return () => undefined;
      },
    } as unknown as BrowserAuthSession;
    const bindPrincipal = vi.fn(async () => undefined);
    const host = {
      bindPrincipal,
      deviceId: async () => 'device',
      publicKey: async () => 'key',
      signDeviceChallenge: async () => 'signature',
      discover: async () => ({ models: [], diagnostics: [] }),
    } as unknown as LocalAiHost;
    let connections = 0;
    const api = {
      localAi: {
        deviceChallenge: async () => ({
          challengeId: 'challenge',
          bytes: 'bytes',
          expiresAtMs: 1,
        }),
        connect: async (_input: unknown, options: { signal: AbortSignal }) => {
          const number = ++connections;
          return (async function* () {
            yield {
              kind: 'connected',
              connectionId: `connection-${number}`,
              generation: number,
            };
            await new Promise<void>((resolve) =>
              options.signal.addEventListener('abort', () => resolve(), {
                once: true,
              }),
            );
          })();
        },
      },
    } as unknown as ApiClient;
    const service = createAiExecutionService({
      localHost: () => host,
      session: rotatingSession,
      api,
      reconnectDelaysMs: [1],
    });
    const connected = vi.fn();
    service.subscribeConnected(connected);
    try {
      await service.connectDevice();
      credential = 'second';
      authChanged();
      expect(await service.connectDevice()).toEqual({
        kind: 'connected',
        deviceId: 'device',
        connectionId: 'connection-1',
      });
      expect(connections).toBe(1);
      expect(connected).toHaveBeenCalledOnce();
      expect(bindPrincipal).toHaveBeenCalledOnce();
      expect(bindPrincipal).toHaveBeenCalledWith('user');
    } finally {
      await service.dispose();
    }
  });

  it('publishes an in-flight task once with the renewed credential without aborting the helper', async () => {
    let credential = 'first';
    let authChanged!: () => void;
    let releaseAssignment!: () => void;
    const assignmentGate = new Promise<void>((resolve) => {
      releaseAssignment = resolve;
    });
    let finish!: () => void;
    const taskGate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const assignment = {
      fence: {
        assignmentId: 'assignment',
        connectionId: 'connection',
        generation: 1,
      },
      principalId: 'user',
      deviceId: 'device',
      offeringId: 'device:codex:model',
      command: {
        kind: 'session.run-turn',
        sessionHandle: 'local-session',
        turn: {
          requestId: 'turn',
          messages: [{ role: 'user', content: 'Continue the design.' }],
          params: { maxTokens: 100 },
          executionProfile: { timeoutMs: 1000 },
          output: { kind: 'text' },
        },
      },
    } as const;
    const bindPrincipal = vi.fn(async () => undefined);
    const execute = vi.fn(async function* (
      _input: unknown,
      signal: AbortSignal,
    ) {
      await taskGate;
      signal.throwIfAborted();
      yield {
        fence: assignment.fence,
        sequence: 1,
        event: { kind: 'completed', outcome: 'completed' },
      } as const;
    });
    const acknowledge = vi.fn(async () => undefined);
    const host = {
      bindPrincipal,
      execute,
      acknowledge,
      deviceId: async () => 'device',
      publicKey: async () => 'key',
      signDeviceChallenge: async () => 'signature',
    } as unknown as LocalAiHost;
    const rotatingSession = {
      getSnapshot: session.getSnapshot,
      requireRequestAuthorization: () => ({ credential }),
      subscribe: (listener: () => void) => {
        authChanged = listener;
        return () => undefined;
      },
    } as unknown as BrowserAuthSession;
    const receipts: Array<{ credential: string; outcome: string }> = [];
    const connect = vi.fn(
      async (_input: unknown, options: { signal: AbortSignal }) =>
        (async function* () {
          yield {
            kind: 'connected',
            connectionId: 'connection',
            generation: 1,
          };
          await assignmentGate;
          yield { kind: 'assignment', assignment };
          await new Promise<void>((resolve) =>
            options.signal.addEventListener('abort', () => resolve(), {
              once: true,
            }),
          );
        })(),
    );
    const api = {
      localAi: {
        deviceChallenge: async () => ({
          challengeId: 'challenge',
          bytes: 'bytes',
          expiresAtMs: 1,
        }),
        connect,
        claim: async () => ({ stage: 'accepted', lastSequence: 0 }),
        started: async () => ({ stage: 'started', lastSequence: 0 }),
        publish: async (publication: { event: { outcome: string } }) => {
          receipts.push({ credential, outcome: publication.event.outcome });
          return { lastSequence: 1 };
        },
      },
    } as unknown as ApiClient;
    const service = createAiExecutionService({
      localHost: () => host,
      session: rotatingSession,
      api,
    });
    try {
      await service.connectDevice();
      releaseAssignment();
      await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
      credential = 'second';
      authChanged();
      await service.connectDevice();
      finish();
      await vi.waitFor(() => expect(acknowledge).toHaveBeenCalledOnce());
      expect(receipts).toEqual([
        { credential: 'second', outcome: 'completed' },
      ]);
      expect(connect).toHaveBeenCalledOnce();
      expect(execute).toHaveBeenCalledOnce();
      expect(bindPrincipal).toHaveBeenCalledOnce();
    } finally {
      releaseAssignment();
      finish();
      await service.dispose();
    }
  });

  it.each(['logout', 'account', 'session'] as const)(
    'retires the helper on %s changes',
    async (change) => {
      let current:
        | {
            status: 'authenticated';
            principal: { userId: string; sessionId: string };
          }
        | { status: 'anonymous' } = {
        status: 'authenticated',
        principal: { userId: 'user', sessionId: 'session' },
      };
      let authChanged!: () => void;
      let streamSignal: AbortSignal | undefined;
      const changingSession = {
        getSnapshot: () => current,
        subscribe: (listener: () => void) => {
          authChanged = listener;
          return () => undefined;
        },
      } as unknown as BrowserAuthSession;
      const bindPrincipal = vi.fn(async () => undefined);
      const host = {
        bindPrincipal,
        deviceId: async () => 'device',
        publicKey: async () => 'key',
        signDeviceChallenge: async () => 'signature',
      } as unknown as LocalAiHost;
      const api = {
        localAi: {
          deviceChallenge: async () => ({
            challengeId: 'challenge',
            bytes: 'bytes',
            expiresAtMs: 1,
          }),
          connect: async (
            _input: unknown,
            { signal }: { signal: AbortSignal },
          ) => {
            streamSignal = signal;
            return (async function* () {
              yield {
                kind: 'connected',
                connectionId: 'connection',
                generation: 1,
              };
              await new Promise<void>((resolve) =>
                signal.addEventListener('abort', () => resolve(), {
                  once: true,
                }),
              );
            })();
          },
        },
      } as unknown as ApiClient;
      const service = createAiExecutionService({
        localHost: () => host,
        session: changingSession,
        api,
      });
      try {
        await service.connectDevice();
        current =
          change === 'logout'
            ? { status: 'anonymous' }
            : {
                status: 'authenticated',
                principal: {
                  userId: change === 'account' ? 'other' : 'user',
                  sessionId: 'another-session',
                },
              };
        authChanged();
        await vi.waitFor(() =>
          expect(bindPrincipal).toHaveBeenCalledWith(null),
        );
        expect(streamSignal?.aborted).toBe(true);
      } finally {
        await service.dispose();
      }
    },
  );
});

describe('device reconnect', () => {
  it('slows down after four reattempts, ignores background reads, and shares immediate Retry work', async () => {
    vi.useFakeTimers();
    let release!: () => void;
    let gate: Promise<void> | undefined;
    const deviceId = vi.fn(async () => {
      await gate;
      throw new TypeError('fetch failed');
    });
    const host = {
      bindPrincipal: async () => undefined,
      deviceId,
    } as unknown as LocalAiHost;
    const service = createAiExecutionService({
      localHost: () => host,
      session,
      api: {} as ApiClient,
    });
    const changed = vi.fn();
    service.subscribeConnectionStatus(changed);
    try {
      await service.connectDevice();
      expect(service.getConnectionStatus()).toBe('reconnecting');
      await vi.advanceTimersByTimeAsync(8_250);
      expect(deviceId).toHaveBeenCalledTimes(5);
      expect(service.getConnectionStatus()).toBe('lost');
      await service.connectDevice();
      await service.discoverDeviceModels();
      expect(deviceId).toHaveBeenCalledTimes(5);
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const first = service.retryDeviceConnection();
      const second = service.retryDeviceConnection();
      expect(first).toBe(second);
      await vi.advanceTimersByTimeAsync(0);
      expect(deviceId).toHaveBeenCalledTimes(6);
      release();
      await first;
      await vi.advanceTimersByTimeAsync(8_250);
      expect(deviceId).toHaveBeenCalledTimes(10);
      expect(service.getConnectionStatus()).toBe('lost');
      expect(changed).toHaveBeenCalled();
    } finally {
      await service.dispose();
      vi.useRealTimers();
    }
  });

  it('reconnects the device without manual Retry after an extended outage', async () => {
    vi.useFakeTimers();
    let available = false;
    const deviceId = vi.fn(async () => {
      if (!available) throw new TypeError('Helper unavailable');
      return 'device';
    });
    const host = {
      bindPrincipal: async () => undefined,
      deviceId,
      publicKey: async () => 'key',
      signDeviceChallenge: async () => 'signature',
      discover: async () => ({ models: [], diagnostics: [] }),
    } as unknown as LocalAiHost;
    const api = {
      localAi: {
        deviceChallenge: async () => ({
          challengeId: 'challenge',
          bytes: 'bytes',
          expiresAtMs: 1,
        }),
        connect: async (_input: unknown, { signal }: { signal: AbortSignal }) =>
          (async function* () {
            yield {
              kind: 'connected',
              connectionId: 'recovered',
              generation: 1,
            };
            await new Promise<void>((resolve) =>
              signal.addEventListener('abort', () => resolve(), { once: true }),
            );
          })(),
      },
    } as unknown as ApiClient;
    const service = createAiExecutionService({
      localHost: () => host,
      session,
      api,
    });
    try {
      await service.connectDevice();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(service.getConnectionStatus()).toBe('lost');
      expect(deviceId).toHaveBeenCalledTimes(5);
      available = true;
      await vi.advanceTimersByTimeAsync(30_000);
      expect(service.getConnectionStatus()).toBe('connected');
      expect(deviceId).toHaveBeenCalledTimes(6);
    } finally {
      await service.dispose();
      vi.useRealTimers();
    }
  });

  it.each(['dispose', 'account'] as const)(
    'clears scheduled retries on %s',
    async (reason) => {
      vi.useFakeTimers();
      let currentUser = 'user';
      let authChanged!: () => void;
      const auth = {
        getSnapshot: () => ({
          status: 'authenticated',
          principal: { userId: currentUser, sessionId: 'session' },
        }),
        subscribe: (listener: () => void) => {
          authChanged = listener;
          return () => undefined;
        },
      } as unknown as BrowserAuthSession;
      const deviceId = vi.fn(async () => {
        throw new TypeError('fetch failed');
      });
      const host = {
        bindPrincipal: async () => undefined,
        deviceId,
      } as unknown as LocalAiHost;
      const service = createAiExecutionService({
        localHost: () => host,
        session: auth,
        api: {} as ApiClient,
      });
      try {
        await service.connectDevice();
        if (reason === 'dispose') await service.dispose();
        else {
          currentUser = 'other';
          authChanged();
        }
        await vi.runAllTimersAsync();
        expect(deviceId).toHaveBeenCalledOnce();
        expect(service.getConnectionStatus()).toBe('idle');
      } finally {
        await service.dispose();
        vi.useRealTimers();
      }
    },
  );
});
