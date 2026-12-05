import { expect, it, vi } from 'vitest';
import type { LocalAiHost } from '@/platform';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import type { ApiClient } from '@/shared/api/client';
import { createHelperPrincipalLease } from '@/features/agent/local/helperPrincipalLease';
import { createNativeLocalAiHost } from '../../../../../../../apps/native/src/host/localAiHost';
import { createBrowserToolExecution } from '@/features/editor/core/browser/browserToolExecution';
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
  expect(h.agent.bindPrincipal.mock.calls).toEqual([
    ['user'],
    [null],
    ['user'],
  ]);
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
  expect(h.ai.bindPrincipal).toHaveBeenLastCalledWith('b');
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
  const challenge = vi.fn(async () => ({
    challengeId: 'c',
    bytes: 'b',
    expiresAtMs: 1,
  }));
  const api = {
    localAi: {
      deviceChallenge: challenge,
      connect: async (_input: unknown, options: { signal: AbortSignal }) =>
        (async function* () {
          yield {
            kind: 'connected',
            connectionId: 'connection',
            generation: 1,
          };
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
    challenge,
    connection: createLocalAiConnection({
      host,
      session,
      api,
      principals: lease,
    }),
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

it('binds both native identities for a Free local browser call', async () => {
  const bindCalls: string[] = [];
  const serverFetch = vi.spyOn(globalThis, 'fetch');
  try {
    const ai = createNativeLocalAiHost(
      async (command, args) => {
        if (command === 'local_ai_bind_principal')
          bindCalls.push(`ai:${args?.principalId}`);
        else throw new Error(`unexpected native command: ${command}`);
        return null;
      },
      (onmessage) => ({ onmessage }),
    );
    const workspaceKey = '["workspace","local","owner","library","doc"]';
    const mainAnchor = `page:${workspaceKey}:main`;
    ai.registerBrowserWorkspace!(
      'doc',
      'owner',
      createBrowserToolExecution({
        workspaceId: 'doc',
        workspaceKey,
        editor: {
          tabsOwned: true,
          getWorkspaceKey: () => workspaceKey,
          getPanes: () => [],
          getContents: () => [],
          getVisibleContents: () => [],
          getAnchor: () => mainAnchor,
          getMainAnchor: () => mainAnchor,
          open() {},
          getBrowserOpenTarget: () => ({
            paneId: 'space-1',
            open: () => false,
          }),
          revealSpaceView: () => false,
          show() {},
          select() {},
        },
        create: () => null,
        assertAccess() {},
      }),
    );
    const lease = createHelperPrincipalLease({
      ai,
      agent: {
        bindPrincipal: async (id) => {
          bindCalls.push(`agent:${id}`);
        },
      },
    });
    lease.hold('owner');
    await lease.bindAgent('owner');
    await expect(
      ai.executeBrowserWorkspace!('doc', 'owner', { action: 'list' }, 'op'),
    ).resolves.toEqual({ result: { views: [] } });
    expect(bindCalls).toEqual(['ai:owner', 'agent:owner']);
    expect(serverFetch).not.toHaveBeenCalled();
  } finally {
    serverFetch.mockRestore();
  }
});
it('rolls back a partial native bind and retries both identities', async () => {
  const h = hosts();
  h.agent.bindPrincipal.mockRejectedValueOnce(new Error('failed'));
  const lease = createHelperPrincipalLease(h);
  lease.hold('owner');
  await expect(lease.bindAgent('owner')).rejects.toThrow('failed');
  expect(h.ai.bindPrincipal).toHaveBeenLastCalledWith(null);
  await lease.bindAgent('owner');
  expect(h.ai.bindPrincipal.mock.calls).toEqual([['owner'], [null], ['owner']]);
});

it('completes partial-bind rollback before the next account binds', async () => {
  const h = hosts();
  let fail!: (error: Error) => void;
  h.agent.bindPrincipal.mockImplementationOnce(
    () =>
      new Promise<void>((_resolve, reject) => {
        fail = reject;
      }),
  );
  const lease = createHelperPrincipalLease(h);
  const old = lease.hold('old');
  const binding = lease.bindAgent('old');
  const rejected = expect(binding).rejects.toThrow('failed');
  await vi.waitFor(() =>
    expect(h.agent.bindPrincipal).toHaveBeenCalledWith('old'),
  );
  lease.hold('new');
  const next = lease.bindAgent('new');
  const releasing = old();
  fail(new Error('failed'));
  await rejected;
  await next;
  await releasing;
  expect(h.agent.bindPrincipal).toHaveBeenLastCalledWith('new');
  expect(h.ai.bindPrincipal).toHaveBeenLastCalledWith('new');
});

it('a temporary Pro challenge failure never unbinds the active on-device agent', async () => {
  const { lease, h, unbinds } = leaseWithUnbind();
  const releaseAgent = lease.hold('user');
  await lease.bindAgent('user');
  const { bindPrincipal, challenge, connection } = proConnection(lease);
  challenge.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  try {
    await expect(connection.start()).rejects.toThrow('Failed to fetch');
    expect(bindPrincipal).not.toHaveBeenCalledWith(null);
    expect(unbinds()).toBe(0);
    await lease.bindAgent('user');
    expect(h.agent.bindPrincipal).toHaveBeenCalledTimes(1);
    await connection.dispose();
    expect(unbinds()).toBe(0);
  } finally {
    await connection.dispose();
    await releaseAgent();
  }
  expect(unbinds()).toBe(1);
});
