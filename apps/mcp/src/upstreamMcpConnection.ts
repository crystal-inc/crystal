import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { acquireLocalRelay } from './localRelayConnection.js';
import { createRelayFetch, probeRelay } from './relayAuthentication.js';
import { RELAY_PROTOCOL_VERSION } from './relayProtocol.js';
import { resumedHttpTransport } from './resumedHttpTransport.js';
import type { UpstreamSession } from './stdioWorkerProtocol.js';

type Relay = Awaited<ReturnType<typeof acquireLocalRelay>>;

export async function openUpstreamConnection(
  relay: Relay,
  signal: AbortSignal,
  resume?: UpstreamSession,
) {
  const client = new Client({ name: 'Crystal local bridge', version: '0.1.0' });
  const transport = new StreamableHTTPClientTransport(
    new URL(relay.origin + '/mcp'),
    {
      fetch: createRelayFetch(relay.config, relay.credential, relay.origin),
      ...(resume && { sessionId: resume.id }),
    },
  );
  try {
    if (resume) transport.setProtocolVersion(resume.protocolVersion);
    await client.connect(resume ? resumedHttpTransport(transport) : transport, {
      signal,
      timeout: 60_000,
    });
    if (resume) await client.ping({ signal, timeout: 1500 });
    signal.throwIfAborted();
    return {
      client,
      transport,
      relay,
      instructions: resume?.instructions ?? client.getInstructions() ?? '',
      borrowedSession: Boolean(resume),
      preserveBinding: Boolean(resume),
    };
  } catch (error) {
    await client.close();
    throw error;
  }
}

export type UpstreamConnection = Awaited<
  ReturnType<typeof openUpstreamConnection>
>;

/** Only a definite loss can release an existing document binding. */
export async function upstreamSessionAlive(
  connection: UpstreamConnection,
  signal: AbortSignal,
) {
  try {
    await connection.client.ping({ signal, timeout: 1500 });
    return true;
  } catch (error) {
    signal.throwIfAborted();
    // The transport authenticates the listener before sending this session ID.
    if (error instanceof StreamableHTTPError && error.code === 404)
      return false;
    const { config, credential, origin } = connection.relay;
    const endpoint = await probeRelay(config, credential, origin, signal);
    signal.throwIfAborted();
    if (
      endpoint === 'missing' ||
      (endpoint && endpoint.protocolVersion !== RELAY_PROTOCOL_VERSION)
    )
      return false;
    throw error;
  }
}

export function snapshotUpstream(
  connection: UpstreamConnection | undefined,
): UpstreamSession | undefined {
  const id = connection?.transport.sessionId;
  const protocolVersion = connection?.transport.protocolVersion;
  if (!connection || !id || !protocolVersion) return undefined;
  return {
    origin: connection.relay.origin,
    id,
    protocolVersion,
    instructions: connection.instructions,
  };
}
