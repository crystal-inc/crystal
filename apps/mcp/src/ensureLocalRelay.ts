import {
  isJsonObject,
  MCP_LOCAL_PORT,
} from '@repo/api-contracts/mcp-host/relay';
import { startLocalServer } from './localServer.js';
import type { LocalConfiguration, ToolCatalog } from './localConfiguration.js';
import { authenticateRelay } from './relayAuthentication.js';

/**
 * The installations' own addresses: production at `MCP_LOCAL_PORT`, each dev slot just above it.
 * A relay that has to move skips them, so it never takes another installation's address.
 */
const RESERVED_FIRST = MCP_LOCAL_PORT;
const RESERVED_LAST = MCP_LOCAL_PORT + 64;

export async function ensureLocalRelay(
  config: LocalConfiguration,
  credential: string,
  onDescription: (catalog: ToolCatalog) => Promise<void>,
  dataDirectory?: string,
) {
  const reuse = (origin: string) => ({
    origin,
    owned: false,
    close: async () => {},
  });
  // Native and stdio must start at the same saved candidate, even if its owner
  // stopped. Probing it and then binding the default could create two relays.
  const firstPort = Number(new URL(config.origin).port);
  for (let port = firstPort; port <= 65535; port++) {
    if (port !== firstPort && port >= RESERVED_FIRST && port <= RESERVED_LAST)
      continue;
    try {
      const server = await startLocalServer({
        port,
        dataDirectory,
        apiOrigin: config.apiOrigin,
        hostOrigins: config.hostOrigins,
        credential,
        // An installation's relay is reached by its address, as agent apps are configured.
        allowAnonymous: true,
        onDescription,
      });
      return { ...server, owned: true };
    } catch (error) {
      if (!isJsonObject(error) || error.code !== 'EADDRINUSE') throw error;
      const origin = `http://127.0.0.1:${port}`;
      if (await authenticateRelay(config, credential, origin))
        return reuse(origin);
    }
  }
  throw new Error('MCP_RELAY_PORTS_EXHAUSTED');
}
