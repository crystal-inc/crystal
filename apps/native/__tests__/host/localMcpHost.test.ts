import { expect, it, vi } from 'vitest';
import { createNativeLocalMcpHost } from '../../src/host/localMcpHost';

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
