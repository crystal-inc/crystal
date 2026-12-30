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

/** Publish the authorizer at once. Only callers arriving during launch share its result. */
export function beginNativeMcpHost(input: {
  invoke(command: string, args?: Record<string, unknown>): Promise<unknown>;
  apiOrigin: string;
  hostOrigin: string;
  webOrigin?: string;
}) {
  const { invoke, ...parameters } = input;
  let retired = false;
  const starts = new Set<Promise<unknown>>();
  const assertActive = () => {
    if (retired)
      throw new DOMException('Device services stopped', 'AbortError');
  };
  const connect = async () => {
    assertActive();
    const start = invoke('local_mcp_start', parameters);
    starts.add(start);
    try {
      return nativeMcpConnectionSchema.parse(await start);
    } finally {
      starts.delete(start);
    }
  };

  let pending = true;
  const opening = connect().then(
    ({ origin, clients }) => {
      pending = false;
      for (const client of clients) {
        if (client.status === 'failed' || client.status === 'conflict')
          console.warn(
            `[crystal-native] MCP configuration ${client.status}: ${client.client}`,
          );
      }
      return origin;
    },
    (error: unknown) => {
      pending = false;
      console.warn('[crystal-native] Local MCP not started yet', error);
      return undefined;
    },
  );

  const resolveRelayOrigin = async () => {
    // Registration rediscovers the relay if launch failed or the
    // process could have restarted. The default port is a valid success.
    if (pending) {
      const origin = await opening;
      if (origin !== undefined) return origin;
    }
    return (await connect()).origin;
  };

  const host = createNativeLocalMcpHost(
    async (command, args) => {
      if (command === 'local_mcp_authorize_host') await opening;
      assertActive();
      return invoke(command, args);
    },
    MCP_LOCAL_ORIGIN,
    resolveRelayOrigin,
  );
  // A retry can itself still be waiting for Node when the last view
  // leaves. Close admission before draining starts, then native can stop.
  const retire = async () => {
    retired = true;
    await Promise.allSettled(starts);
    await opening;
  };
  return { host, opening, retire };
}
