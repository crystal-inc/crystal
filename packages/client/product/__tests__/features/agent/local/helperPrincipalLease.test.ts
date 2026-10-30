import { expect, it, vi } from 'vitest';
import type { LocalAiHost } from '@/platform';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import type { ApiClient } from '@/shared/api/client';
import { createHelperPrincipalLease } from '@/features/agent/local/helperPrincipalLease';
import { createLocalAiConnection } from '@/features/ai-agent/localAiConnection';

function hosts() {
  const agent = { bindPrincipal: vi.fn(async (_id: string | null) => {}) };
  const ai = { bindPrincipal: vi.fn(async (_id: string | null) => {}) };
  return { agent, ai };
}
/** The lease unbinds through every host present, so both agree on the principal. */
function leaseWithUnbind() {
  const h = hosts();
  const lease = createHelperPrincipalLease(h);
  const unbinds = () =>
    h.agent.bindPrincipal.mock.calls.filter(([id]) => id === null).length;
  return { lease, h, unbinds, ai: h.ai };
}

it('unbinds only once the last holder releases, through every host', async () => {
  const { lease, h, unbinds } = leaseWithUnbind();
  const first = lease.hold('user');
  const second = lease.hold('user');
  expect(lease.idle()).toBe(false);
  await first();
  await first();
  expect(unbinds()).toBe(0);
  await second();
  expect(unbinds()).toBe(1);
  expect(h.ai.bindPrincipal).toHaveBeenCalledWith(null);
  expect(lease.idle()).toBe(true);
});

it('binds the agent once, and again after an unbind or a different principal', async () => {
  const { lease, h } = leaseWithUnbind();
  const release = lease.hold('user');
  await lease.bindAgent('user');
  await lease.bindAgent('user');
  expect(h.agent.bindPrincipal.mock.calls).toEqual([['user']]);
  await release();
  const again = lease.hold('user');
  await lease.bindAgent('user');
  expect(h.agent.bindPrincipal.mock.calls).toEqual([['user'], [null], ['user']]);
  lease.noteBound('other');
  await lease.bindAgent('user');
  expect(h.agent.bindPrincipal).toHaveBeenLastCalledWith('user');
  expect(h.agent.bindPrincipal).toHaveBeenCalledTimes(4);
  await again();
});

it('a release racing a new holder never unbinds after that holder bound', async () => {
  const { lease, h } = leaseWithUnbind();
  const old = lease.hold('a');
  await lease.bindAgent('a');
  const releasing = old();
  lease.hold('b');
  await lease.bindAgent('b');
  await releasing;
  expect(h.agent.bindPrincipal).toHaveBeenLastCalledWith('b');
  expect(lease.idle()).toBe(false);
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
  const { lease, unbinds, ai } = leaseWithUnbind();
  const releaseAgent = lease.hold('user');
  const { bindPrincipal, connection } = proConnection(lease);
  await connection.start();
  expect(bindPrincipal).toHaveBeenCalledWith('user');
  await connection.dispose();
  expect(bindPrincipal).not.toHaveBeenCalledWith(null);
  expect(unbinds()).toBe(0);
  expect(ai.bindPrincipal).not.toHaveBeenCalled();
  await releaseAgent();
  expect(unbinds()).toBe(1);
});

it('a Pro device disconnect without another holder unbinds as before', async () => {
  const { lease, unbinds } = leaseWithUnbind();
  const { connection } = proConnection(lease);
  await connection.start();
  await connection.dispose();
  expect(unbinds()).toBeGreaterThan(0);
});

it('binds the agent again after its binding was invalidated (a restarted helper)', async () => {
  const { lease, h } = leaseWithUnbind();
  const release = lease.hold('user');
  await lease.bindAgent('user');
  lease.invalidateAgent('other');
  await lease.bindAgent('user');
  expect(h.agent.bindPrincipal.mock.calls).toEqual([['user']]);
  lease.invalidateAgent('user');
  await lease.bindAgent('user');
  expect(h.agent.bindPrincipal.mock.calls).toEqual([['user'], ['user']]);
  await release();
});
