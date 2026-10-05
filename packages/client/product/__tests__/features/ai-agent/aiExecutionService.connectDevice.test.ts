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
    const firstClosed = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let connections = 0;
    const host = {
      bindPrincipal: async () => undefined,
      deviceId: async () => 'device',
      publicKey: async () => 'key',
      signDeviceChallenge: async () => 'signature',
      discover: async () => ({ models: [], diagnostics: [] }),
    } as unknown as LocalAiHost;
    const api = { localAi: {
      deviceChallenge: async () => ({ challengeId: 'challenge', bytes: 'bytes', expiresAtMs: 1 }),
      connect: async (_input: unknown, options: { signal: AbortSignal }) => {
        const number = ++connections;
        return (async function* () {
          yield { kind: 'connected', connectionId: `connection-${number}`, generation: number };
          if (number === 1) await firstClosed;
          else await new Promise<void>((resolve) => options.signal.addEventListener('abort', () => resolve(), { once: true }));
        })();
      },
    } } as unknown as ApiClient;
    const service = createAiExecutionService({ localHost: () => host, session, api, reconnectDelaysMs: [1] });
    const connected = vi.fn();
    service.subscribeConnected(connected);
    expect(await service.connectDevice()).toMatchObject({ kind: 'connected', connectionId: 'connection-1' });
    releaseFirst();
    await vi.waitFor(() => expect(connected).toHaveBeenCalledWith({ kind: 'connected', deviceId: 'device', connectionId: 'connection-2' }));
    expect(connections).toBe(2);
    await service.dispose();
  });

  it('reconnects automatically when the same account rotates its credential', async () => {
    let credential = 'first';
    let authChanged!: () => void;
    const rotatingSession = {
      getSnapshot: session.getSnapshot,
      requireRequestAuthorization: () => ({ credential }),
      subscribe: (listener: () => void) => { authChanged = listener; return () => undefined; },
    } as unknown as BrowserAuthSession;
    const host = {
      bindPrincipal: async () => undefined,
      deviceId: async () => 'device',
      publicKey: async () => 'key',
      signDeviceChallenge: async () => 'signature',
      discover: async () => ({ models: [], diagnostics: [] }),
    } as unknown as LocalAiHost;
    let connections = 0;
    const api = { localAi: {
      deviceChallenge: async () => ({ challengeId: 'challenge', bytes: 'bytes', expiresAtMs: 1 }),
      connect: async (_input: unknown, options: { signal: AbortSignal }) => {
        const number = ++connections;
        return (async function* () {
          yield { kind: 'connected', connectionId: `connection-${number}`, generation: number };
          await new Promise<void>((resolve) => options.signal.addEventListener('abort', () => resolve(), { once: true }));
        })();
      },
    } } as unknown as ApiClient;
    const service = createAiExecutionService({ localHost: () => host, session: rotatingSession, api, reconnectDelaysMs: [1] });
    const connected = vi.fn();
    service.subscribeConnected(connected);
    await service.connectDevice();
    credential = 'second';
    authChanged();
    await vi.waitFor(() => expect(connected).toHaveBeenCalledWith({ kind: 'connected', deviceId: 'device', connectionId: 'connection-2' }));
    await service.dispose();
  });
});
