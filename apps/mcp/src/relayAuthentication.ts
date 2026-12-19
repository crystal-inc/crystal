import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isJsonObject } from '@repo/api-contracts/mcp-host/relay';
import {
  observedMcpClientsSchema,
  type McpSetupClient,
} from '@repo/api-contracts/mcp-host/client-setup';
import type { LocalConfiguration } from './localConfiguration.js';
import { RELAY_PROTOCOL_VERSION } from './relayProtocol.js';

export const OBSERVED_CLIENTS_PATH = '/observed-clients';

/** A bearer for one relay lifetime; the reusable installation key stays local. */
export function relayClientToken(credential: string, relayId: string): string {
  return createHmac('sha256', credential)
    .update('crystal-mcp-client\n' + relayId)
    .digest('base64url');
}

/** Asks a relay this installation started with other settings to give its address back. */
export function relayYieldToken(credential: string, relayId: string): string {
  return createHmac('sha256', credential)
    .update('crystal-mcp-yield\n' + relayId)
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
  const identity = await probeRelayIdentity(config, credential, origin, signal);
  if (typeof identity !== 'object') return identity;
  if (!identity.current) return undefined;
  return {
    protocolVersion: identity.protocolVersion,
    relayId: identity.relayId,
  };
}

/**
 * Whether a listener proves this installation's credential and, when it does, whether it runs
 * with `config`'s backend and editor origins (`current`). This installation's relay started with
 * other settings (a stdio bridge from before the backend changed) proves the credential but is
 * not current.
 */
export async function probeRelayIdentity(
  config: LocalConfiguration,
  credential: string,
  origin: string,
  signal?: AbortSignal,
): Promise<
  | { protocolVersion: number; relayId: string; current: boolean }
  | 'missing'
  | undefined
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
      (status.apiOrigin !== undefined &&
        typeof status.apiOrigin !== 'string') ||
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
    if (!timingSafeEqual(proof, Buffer.from(status.proof, 'base64url')))
      return undefined;
    return {
      protocolVersion: status.protocolVersion,
      relayId: status.relayId,
      current:
        status.apiOrigin === config.apiOrigin &&
        config.hostOrigins.every((value) => origins.includes(value)),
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

async function requestRelayObservations(
  config: LocalConfiguration,
  credential: string,
  client?: McpSetupClient,
) {
  const identity = await authenticateRelay(config, credential, config.origin);
  if (!identity) throw new Error('MCP_RELAY_IDENTITY_FAILED');
  const url = new URL(OBSERVED_CLIENTS_PATH, config.origin);
  if (client) url.searchParams.set('client', client);
  const response = await fetch(url, {
    method: client ? 'DELETE' : 'GET',
    headers: { authorization: `Bearer ${identity.clientToken}` },
    signal: AbortSignal.timeout(1500),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('MCP_RELAY_OBSERVATIONS_FAILED');
  return response;
}

export async function readObservedRelayClients(
  config: LocalConfiguration,
  credential: string,
) {
  const response = await requestRelayObservations(config, credential);
  return observedMcpClientsSchema.parse(await response.json()).observedClients;
}

export async function forgetObservedRelayClient(
  config: LocalConfiguration,
  credential: string,
  client: McpSetupClient,
) {
  await requestRelayObservations(config, credential, client);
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
