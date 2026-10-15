import { isJsonObject } from '@repo/api-contracts/mcp-host/relay';
import { startLocalServer } from './localServer.js';
import type { LocalConfiguration, ToolCatalog } from './localConfiguration.js';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export async function ensureLocalRelay(
  config: LocalConfiguration,
  credential: string,
  onDescription: (catalog: ToolCatalog) => Promise<void>,
  previousOrigin?: string,
) {
  const reuse = (origin: string) => ({
    origin,
    owned: false,
    close: async () => {},
  });
  // Native and stdio must start at the same saved candidate, even if its owner
  // stopped. Probing it and then binding the default could create two relays.
  const firstPort = Number(new URL(previousOrigin ?? config.origin).port);
  for (let port = firstPort; port <= 65535; port++) {
    try {
      const server = await startLocalServer({
        port,
        apiOrigin: config.apiOrigin,
        hostOrigins: config.hostOrigins,
        credential,
        onDescription,
      });
      return { ...server, owned: true };
    } catch (error) {
      if (!isJsonObject(error) || error.code !== 'EADDRINUSE') throw error;
      const origin = `http://127.0.0.1:${port}`;
      if (await canReuseRelay(config, credential, origin)) return reuse(origin);
    }
  }
  throw new Error('MCP_RELAY_PORTS_EXHAUSTED');
}

async function canReuseRelay(
  config: LocalConfiguration,
  credential: string,
  origin: string,
): Promise<boolean> {
  try {
    const challenge = randomBytes(32).toString('base64url');
    // Prove relay ownership before sending a credential to an occupied port.
    const response = await fetch(origin + '/health?challenge=' + challenge, {
      signal: AbortSignal.timeout(1500),
      redirect: 'error',
    });
    const status: unknown = await response.json();
    if (
      !response.ok ||
      !isJsonObject(status) ||
      status.origin !== origin ||
      status.apiOrigin !== config.apiOrigin ||
      !Array.isArray(status.hostOrigins) ||
      typeof status.proof !== 'string' ||
      !/^[\w-]{43}$/.test(status.proof)
    )
      return false;
    const origins = status.hostOrigins;
    const proof = createHmac('sha256', credential)
      .update(
        challenge +
          '\n' +
          JSON.stringify({
            origin: status.origin,
            apiOrigin: status.apiOrigin,
            hostOrigins: origins,
          }),
      )
      .digest();
    return (
      timingSafeEqual(proof, Buffer.from(status.proof, 'base64url')) &&
      config.hostOrigins.every((origin) => origins.includes(origin))
    );
  } catch {
    // An occupied port may serve another protocol, invalid JSON, or no reply.
    return false;
  }
}
