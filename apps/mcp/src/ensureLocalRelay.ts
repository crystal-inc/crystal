import { isJsonObject } from '@repo/api-contracts/mcp-host/relay';
import { startLocalServer } from './localServer.js';
import type { LocalConfiguration, ToolCatalog } from './localConfiguration.js';
import { authenticateRelay } from './relayAuthentication.js';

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
    try {
      const server = await startLocalServer({
        port,
        dataDirectory,
        apiOrigin: config.apiOrigin,
        hostOrigins: config.hostOrigins,
        credential,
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
