import { isJsonObject } from '@repo/api-contracts/mcp-host/relay';
import { startLocalServer } from './localServer.js';
import type { LocalConfiguration, ToolCatalog } from './localConfiguration.js';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export async function ensureLocalRelay(
  config: LocalConfiguration,
  credential: string,
  onDescription: (catalog: ToolCatalog) => Promise<void>,
) {
  try {
    const server = await startLocalServer({
      port: Number(new URL(config.origin).port),
      apiOrigin: config.apiOrigin,
      hostOrigins: config.hostOrigins,
      credential,
      onDescription,
    });
    return { ...server, owned: true };
  } catch (error) {
    if (!isJsonObject(error) || error.code !== 'EADDRINUSE') throw error;
    // Reuse only a relay authenticated with this installation's private key.
    const challenge = randomBytes(32).toString('base64url');
    // Prove relay ownership before sending a credential to an occupied port.
    const response = await fetch(
      config.origin + '/health?challenge=' + challenge,
      {
        signal: AbortSignal.timeout(1500),
      },
    );
    const status: unknown = await response.json();
    if (
      !response.ok ||
      !isJsonObject(status) ||
      status.origin !== config.origin ||
      status.apiOrigin !== config.apiOrigin ||
      !Array.isArray(status.hostOrigins) ||
      typeof status.proof !== 'string' ||
      !/^[\w-]{43}$/.test(status.proof)
    )
      throw new Error('MCP_RELAY_CONFLICT');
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
    if (!timingSafeEqual(proof, Buffer.from(status.proof, 'base64url')))
      throw new Error('MCP_RELAY_CONFLICT');
    if (!config.hostOrigins.every((origin) => origins.includes(origin)))
      throw new Error('MCP_RELAY_CONFLICT');
    return { origin: config.origin, owned: false, close: async () => {} };
  }
}
