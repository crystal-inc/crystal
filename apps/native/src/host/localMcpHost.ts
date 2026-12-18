import { z } from 'zod';
import type { ClientHost } from '@repo/product/platform';
import { localMcpHostAuthorizationSchema } from '@repo/api-contracts/mcp-host/authority';
import { MCP_LOCAL_ORIGIN } from '@repo/api-contracts/mcp-host/relay';
import {
  mcpClientConfigurationSchema,
  mcpClientInspectionSchema,
  mcpSetupClientSchema,
  mcpSetupStateSchema,
  observedMcpClientsSchema,
} from '@repo/api-contracts/mcp-host/client-setup';
import type { McpClientSetupHost } from '@repo/product/platform';

/** Only the native control pipe can mint local admission. No installation key crosses IPC. */
export function createNativeLocalMcpHost(
  invoke: (command: string, args: Record<string, unknown>) => Promise<unknown>,
  relayOrigin: string,
  resolveRelayOrigin: () => Promise<string>,
): NonNullable<ClientHost['mcp']> {
  return {
    relayOrigin,
    resolveRelayOrigin,
    clientSetup: createNativeMcpClientSetup(invoke, resolveRelayOrigin),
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
        claims.expiresAt !== expiresAt
      )
        throw new Error('MCP_LOCAL_AUTHORIZATION_MISMATCH');
      return result;
    },
  };
}

/**
 * The device's choice is a file the shell reads without the relay; looking at the agent apps and
 * writing their configurations goes through the relay, which is (re)started first, at launch it
 * may still be waiting for the Node runtime.
 */
export function createNativeMcpClientSetup(
  invoke: (command: string, args: Record<string, unknown>) => Promise<unknown>,
  resolveRelayOrigin: () => Promise<string>,
): McpClientSetupHost {
  return {
    async state() {
      return mcpSetupStateSchema.parse(
        await invoke('local_mcp_setup_state', {}),
      );
    },
    async inspect() {
      await resolveRelayOrigin();
      return mcpClientInspectionSchema.parse(
        await invoke('local_mcp_inspect_clients', {}),
      );
    },
    async observedClients() {
      const read = () => invoke('local_mcp_observed_clients', {});
      const result = await read().catch(async () => {
        await resolveRelayOrigin();
        return read();
      });
      return observedMcpClientsSchema.parse(result).observedClients;
    },
    async apply(choice) {
      if (choice.mode === 'automatic') await resolveRelayOrigin();
      return z
        .object({ clients: z.array(mcpClientConfigurationSchema) })
        .strict()
        .parse(await invoke('local_mcp_apply_setup', { choice })).clients;
    },
    async disconnect(client) {
      await resolveRelayOrigin();
      await invoke('local_mcp_disconnect_client', {
        client: mcpSetupClientSchema.parse(client),
      });
    },
  };
}

const nativeMcpConnectionSchema = z.object({
  origin: z.string(),
  clients: z.array(z.object({ client: z.string(), status: z.string() })),
});

/** Device preparation and the native relay share the admitted product lifetime. */
export async function startNativeMcpHost(input: {
  invoke(command: string, args?: Record<string, unknown>): Promise<unknown>;
  apiOrigin: string;
  hostOrigin: string;
  webOrigin?: string;
}): Promise<ClientHost['mcp']> {
  const { invoke, ...parameters } = input;
  // Every host registration resolves the relay first, so a start that failed
  // here (the Node runtime still installing at launch) is retried by the host
  // session's own backoff instead of leaving MCP off for the whole lifetime.
  const resolveRelayOrigin = async () =>
    nativeMcpConnectionSchema.parse(await invoke('local_mcp_start', parameters))
      .origin;
  let relayOrigin = MCP_LOCAL_ORIGIN;
  try {
    const result = nativeMcpConnectionSchema.parse(
      await invoke('local_mcp_start', parameters),
    );
    for (const client of result.clients) {
      if (client.status === 'failed' || client.status === 'conflict')
        console.warn(
          `[crystal-native] MCP configuration ${client.status}: ${client.client}`,
        );
    }
    relayOrigin = result.origin;
  } catch (error: unknown) {
    console.warn('[crystal-native] Local MCP not started yet', error);
  }
  return createNativeLocalMcpHost(invoke, relayOrigin, resolveRelayOrigin);
}
