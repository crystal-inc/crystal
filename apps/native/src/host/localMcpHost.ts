import type { ClientHost } from '@repo/product/platform';
import { localMcpHostAuthorizationSchema } from '@repo/api-contracts/mcp-host/authority';

/** Only the native control pipe can mint local admission. No installation key crosses IPC. */
export function createNativeLocalMcpHost(
  invoke: (command: string, args: Record<string, unknown>) => Promise<unknown>,
  relayOrigin: string,
  resolveRelayOrigin: () => Promise<string>,
): NonNullable<ClientHost['mcp']> {
  return {
    relayOrigin,
    resolveRelayOrigin,
    async authorizeLocalHost(binding, scope, expiresAt) {
      const result = localMcpHostAuthorizationSchema.parse(
        await invoke('local_mcp_authorize_host', { binding, scope, expiresAt }),
      );
      const claims = result.claims;
      if (
        claims.binding.relayId !== binding.relayId ||
        claims.binding.hostId !== binding.hostId ||
        claims.binding.relayOrigin !== binding.relayOrigin ||
        claims.scope.userId !== scope.userId ||
        claims.scope.sessionId !== scope.sessionId ||
        claims.scope.libraryId !== scope.libraryId ||
        claims.scope.documentId !== scope.documentId ||
        claims.expiresAt !== expiresAt
      )
        throw new Error('MCP_LOCAL_AUTHORIZATION_MISMATCH');
      return result;
    },
  };
}
