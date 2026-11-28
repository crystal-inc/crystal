import { expect, it, vi } from 'vitest';
import {
  createNativeLocalMcpHost,
  startNativeMcpHost,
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
    documentId: 'd',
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
  const host = await startNativeMcpHost({
    invoke,
    apiOrigin: 'http://localhost:5172',
    hostOrigin: 'tauri://localhost',
  });
  warn.mockRestore();
  expect(host).toBeDefined();
  // A host session resolves the relay before it registers, so it retries the
  // native start rather than staying disconnected for the whole lifetime.
  expect(await host!.resolveRelayOrigin!()).toBe(connection.origin);
  expect(invoke).toHaveBeenLastCalledWith('local_mcp_start', {
    apiOrigin: 'http://localhost:5172',
    hostOrigin: 'tauri://localhost',
  });
});
