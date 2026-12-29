import { expect, it, vi } from 'vitest';
import {
  createNativeLocalMcpHost,
  beginNativeMcpHost,
} from '../../src/host/localMcpHost';

it('returns a strict scoped authorization through native IPC without an installation secret', async () => {
  const binding = {
    relayId: '0d2615d0-7cb9-4f4f-a755-1cdf75bc4b9a',
    hostId: '304fbf58-b0f8-44e3-9724-252c3bb95a52',
    relayOrigin: 'http://127.0.0.1:23589',
  };
  const scope = {
    userId: 'u',
    sessionId: 's',
    libraryId: 'l',
  };
  const expiresAt = Date.now() + 60_000;
  const authorization = {
    kind: 'local',
    claims: { binding, scope, expiresAt },
    proof: 'a'.repeat(43),
  };
  const invoke = vi.fn(async () => authorization);
  const host = createNativeLocalMcpHost(
    invoke,
    binding.relayOrigin,
    async () => binding.relayOrigin,
  );
  expect(await host.authorizeLocalHost!(binding, scope, expiresAt)).toEqual(
    authorization,
  );
  expect(invoke).toHaveBeenCalledWith('local_mcp_authorize_host', {
    binding,
    scope,
    expiresAt,
  });
  expect(JSON.stringify(host)).not.toContain('credential');
  invoke.mockResolvedValueOnce({ ...authorization, credential: 'secret' });
  await expect(
    host.authorizeLocalHost!(binding, scope, expiresAt),
  ).rejects.toThrow();
  invoke.mockResolvedValueOnce({
    ...authorization,
    claims: { ...authorization.claims, scope: { ...scope, userId: 'other' } },
  });
  await expect(
    host.authorizeLocalHost!(binding, scope, expiresAt),
  ).rejects.toThrow();
});

it('keeps the relay reachable when the first native start fails', async () => {
  const connection = { origin: 'http://127.0.0.1:7365', clients: [] };
  const invoke = vi
    .fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>()
    // The Node runtime is still installing when device services start.
    .mockRejectedValueOnce('PROVIDER_DOWNLOAD_RESPONSE_INVALID')
    .mockResolvedValue(connection);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { host, opening } = beginNativeMcpHost({
    invoke,
    apiOrigin: 'http://localhost:5172',
    hostOrigin: 'tauri://localhost',
  });
  const resolving = host.resolveRelayOrigin!();
  expect(await opening).toBeUndefined();
  warn.mockRestore();
  expect(host).toBeDefined();
  // A host session resolves the relay before it registers, so it retries the
  // native start rather than staying disconnected for the whole lifetime.
  expect(await resolving).toBe(connection.origin);
  expect(invoke).toHaveBeenLastCalledWith('local_mcp_start', {
    apiOrigin: 'http://localhost:5172',
    hostOrigin: 'tauri://localhost',
  });
});

it('reads the device choice without the relay and starts the relay to look at agent apps', async () => {
  const calls: string[] = [];
  const replies: Record<string, unknown> = {
    local_mcp_setup_state: { offered: true, choice: null },
    local_mcp_inspect_clients: {
      entry: {
        name: 'crystal',
        url: 'http://127.0.0.1:23589/mcp',
        command: '/node',
        args: ['/mcp.mjs', '--stdio', '--connection', '/c.json'],
      },
      clients: [
        { client: 'codex', installed: true, status: 'absent', via: [] },
      ],
    },
    local_mcp_apply_setup: {
      clients: [{ client: 'codex', status: 'configured' }],
    },
    local_mcp_observed_clients: {
      observedClients: [{ name: 'custom' }],
    },
  };
  const invoke = vi.fn(async (command: string) => {
    calls.push(command);
    return replies[command];
  });
  const resolve = vi.fn(async () => {
    calls.push('start');
    return 'http://127.0.0.1:23589';
  });
  const setup = createNativeLocalMcpHost(
    invoke,
    'http://127.0.0.1:23589',
    resolve,
  ).clientSetup!;
  expect(await setup.state()).toEqual({ offered: true, choice: null });
  expect(calls).toEqual(['local_mcp_setup_state']);
  expect((await setup.inspect()).clients).toHaveLength(1);
  expect(calls.slice(1)).toEqual(['start', 'local_mcp_inspect_clients']);
  calls.length = 0;
  expect(await setup.observedClients!()).toEqual([{ name: 'custom' }]);
  expect(calls).toEqual(['local_mcp_observed_clients']);
  calls.length = 0;
  invoke.mockImplementationOnce(async (command) => {
    calls.push(command);
    throw new Error('borrowed relay stopped');
  });
  expect(await setup.observedClients!()).toEqual([{ name: 'custom' }]);
  expect(calls).toEqual([
    'local_mcp_observed_clients',
    'start',
    'local_mcp_observed_clients',
  ]);
  calls.length = 0;
  expect(await setup.apply({ mode: 'automatic', clients: ['codex'] })).toEqual([
    { client: 'codex', status: 'configured' },
  ]);
  expect(calls).toEqual(['start', 'local_mcp_apply_setup']);
  expect(invoke).toHaveBeenLastCalledWith('local_mcp_apply_setup', {
    choice: { mode: 'automatic', clients: ['codex'] },
  });
  calls.length = 0;
  replies.local_mcp_apply_setup = { clients: [] };
  await setup.apply({ mode: 'later' });
  // Recording "later" needs no relay.
  expect(calls).toEqual(['local_mcp_apply_setup']);
  calls.length = 0;
  await setup.disconnect!('codex');
  expect(calls).toEqual(['start', 'local_mcp_disconnect_client']);
  expect(invoke).toHaveBeenLastCalledWith('local_mcp_disconnect_client', {
    client: 'codex',
  });
  replies.local_mcp_setup_state = {
    offered: true,
    choice: { mode: 'automatic', clients: ['unknown'] },
  };
  await expect(setup.state()).rejects.toThrow();
});
