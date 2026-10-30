import { expect, it, vi } from 'vitest';
import type { LocalAiHost } from '@/platform';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import type { ApiClient } from '@/shared/api/client';
import { createHelperPrincipalLease } from '@/features/agent/local/helperPrincipalLease';
import { createLocalAiConnection } from '@/features/ai-agent/localAiConnection';

it('unbinds only once the last holder releases', async () => {
  const unbind = vi.fn(async () => {});
  const lease = createHelperPrincipalLease(unbind);
  const first = lease.hold('user');
  const second = lease.hold('user');
  expect(lease.idle()).toBe(false);
  await first();
  await first();
  expect(unbind).not.toHaveBeenCalled();
  await second();
  expect(unbind).toHaveBeenCalledTimes(1);
  expect(lease.idle()).toBe(true);
});

function proConnection(lease: ReturnType<typeof createHelperPrincipalLease>) {
  const bindPrincipal = vi.fn(async (_value: string | null) => {});
  const host = {
    bindPrincipal,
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
        challengeId: 'c',
        bytes: 'b',
        expiresAtMs: 1,
      }),
      connect: async (_input: unknown, options: { signal: AbortSignal }) =>
        (async function* () {
          yield { kind: 'connected', connectionId: 'connection', generation: 1 };
          await new Promise<void>((resolve) =>
            options.signal.addEventListener('abort', () => resolve(), {
              once: true,
            }),
          );
        })(),
    },
  } as unknown as ApiClient;
  return {
    bindPrincipal,
    connection: createLocalAiConnection({ host, session, api, principals: lease }),
  };
}

it('a Pro device disconnect keeps the helper bound while the local agent holds the principal', async () => {
  const unbind = vi.fn(async () => {});
  const lease = createHelperPrincipalLease(unbind);
  const releaseAgent = lease.hold('user');
  const { bindPrincipal, connection } = proConnection(lease);
  await connection.start();
  expect(bindPrincipal).toHaveBeenCalledWith('user');
  await connection.dispose();
  expect(bindPrincipal).not.toHaveBeenCalledWith(null);
  expect(unbind).not.toHaveBeenCalled();
  await releaseAgent();
  expect(unbind).toHaveBeenCalledTimes(1);
});

it('a Pro device disconnect without another holder unbinds as before', async () => {
  const unbind = vi.fn(async () => {});
  const lease = createHelperPrincipalLease(unbind);
  const { connection } = proConnection(lease);
  await connection.start();
  await connection.dispose();
  expect(unbind).toHaveBeenCalled();
});
