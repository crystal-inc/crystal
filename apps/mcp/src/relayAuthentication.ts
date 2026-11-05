import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isJsonObject } from '@repo/api-contracts/mcp-host/relay';
import type { LocalConfiguration } from './localConfiguration.js';
import { RELAY_PROTOCOL_VERSION } from './relayProtocol.js';

/** A bearer for one relay lifetime; the reusable installation key stays local. */
export function relayClientToken(credential: string, relayId: string): string {
  return createHmac('sha256', credential)
    .update('crystal-mcp-client\n' + relayId)
    .digest('base64url');
}

/** Inspect a relay's signed identity even if it uses a different protocol.
 * This does not grant a bearer to an incompatible listener. */
export async function probeRelay(
  config: LocalConfiguration,
  credential: string,
  origin: string,
  signal?: AbortSignal,
): Promise<
  { protocolVersion: number; relayId: string } | 'missing' | undefined
> {
  try {
    const challenge = randomBytes(32).toString('base64url');
    const response = await fetch(origin + '/health?challenge=' + challenge, {
      signal: AbortSignal.any([
        AbortSignal.timeout(1500),
        ...(signal ? [signal] : []),
      ]),
      redirect: 'error',
    });
    const status: unknown = await response.json();
    if (
      !response.ok ||
      !isJsonObject(status) ||
      status.origin !== origin ||
      status.apiOrigin !== config.apiOrigin ||
      typeof status.protocolVersion !== 'number' ||
      !Number.isInteger(status.protocolVersion) ||
      !Array.isArray(status.hostOrigins) ||
      !status.hostOrigins.every((value) => typeof value === 'string') ||
      typeof status.relayId !== 'string' ||
      !/^[0-9a-f-]{36}$/.test(status.relayId) ||
      typeof status.proof !== 'string' ||
      !/^[\w-]{43}$/.test(status.proof)
    )
      return undefined;
    const origins = status.hostOrigins;
    const proof = createHmac('sha256', credential)
      .update(
        challenge +
          '\n' +
          JSON.stringify({
            origin: status.origin,
            apiOrigin: status.apiOrigin,
            hostOrigins: status.hostOrigins,
            relayId: status.relayId,
            protocolVersion: status.protocolVersion,
          }),
      )
      .digest();
    if (
      !timingSafeEqual(proof, Buffer.from(status.proof, 'base64url')) ||
      !config.hostOrigins.every((value) => origins.includes(value))
    )
      return undefined;
    return {
      protocolVersion: status.protocolVersion,
      relayId: status.relayId,
    };
  } catch (error) {
    if (
      error instanceof TypeError &&
      isJsonObject(error.cause) &&
      error.cause.code === 'ECONNREFUSED'
    )
      return 'missing';
    return undefined;
  }
}

export async function authenticateRelay(
  config: LocalConfiguration,
  credential: string,
  origin: string,
  signal?: AbortSignal,
): Promise<{ clientToken: string; relayId: string } | undefined> {
  const identity = await probeRelay(config, credential, origin, signal);
  if (
    typeof identity !== 'object' ||
    identity.protocolVersion !== RELAY_PROTOCOL_VERSION
  )
    return undefined;
  return {
    clientToken: relayClientToken(credential, identity.relayId),
    relayId: identity.relayId,
  };
}

/** Covers every SDK request, including background SSE retries and DELETE. */
export function createRelayFetch(
  config: LocalConfiguration,
  credential: string,
  origin: string,
): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== origin || url.pathname !== '/mcp')
      throw new Error('MCP_RELAY_REQUEST_INVALID');
    const identity = await authenticateRelay(
      config,
      credential,
      origin,
      request.signal,
    );
    request.signal.throwIfAborted();
    if (!identity) throw new Error('MCP_RELAY_IDENTITY_FAILED');
    request.headers.set('Authorization', 'Bearer ' + identity.clientToken);
    return fetch(request, { redirect: 'error' });
  };
}
