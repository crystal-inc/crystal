import { setTimeout as delay } from 'node:timers/promises';
import {
  isJsonObject,
  MCP_LOCAL_PORT,
} from '@repo/api-contracts/mcp-host/relay';
import { startLocalServer } from './localServer.js';
import type { LocalConfiguration, ToolCatalog } from './localConfiguration.js';
import {
  authenticateRelay,
  probeRelayIdentity,
  relayYieldToken,
} from './relayAuthentication.js';
import { RELAY_PROTOCOL_VERSION } from './relayProtocol.js';

/**
 * The installations' own addresses: production at `MCP_LOCAL_PORT`, each dev slot just above it.
 * A relay that has to move skips them, so it never takes another installation's address.
 */
const RESERVED_FIRST = MCP_LOCAL_PORT;
const RESERVED_LAST = MCP_LOCAL_PORT + 64;
/** How long a relay that gave its address back may take to release the port. */
const YIELDED_PORT_MS = 3000;

export interface LocalRelay {
  readonly origin: string;
  readonly owned: boolean;
  close(): Promise<void>;
  /** Settles once an owned stdio relay gave its address back to the desktop and closed. */
  readonly yielded?: Promise<void>;
}

const isAddressInUse = (error: unknown) =>
  isJsonObject(error) && error.code === 'EADDRINUSE';

export async function ensureLocalRelay(
  config: LocalConfiguration,
  credential: string,
  onDescription: (catalog: ToolCatalog) => Promise<void>,
  dataDirectory?: string,
  /**
   * `desktop`: the app's own start, which takes its address back from this installation's stdio
   * relay running with other settings. `stdio`: a bridge's relay, which gives it back.
   */
  starter: 'desktop' | 'stdio' = 'stdio',
): Promise<LocalRelay> {
  const reuse = (origin: string): LocalRelay => ({
    origin,
    owned: false,
    close: async () => {},
  });
  const listen = async (port: number): Promise<LocalRelay> => ({
    ...(await startLocalServer({
      port,
      dataDirectory,
      apiOrigin: config.apiOrigin,
      hostOrigins: config.hostOrigins,
      credential,
      // An installation's relay is reached by its address, as agent apps are configured.
      allowAnonymous: true,
      onDescription,
      yieldable: starter === 'stdio',
    })),
    owned: true,
  });
  // Native and stdio must start at the same saved candidate, even if its owner
  // stopped. Probing it and then binding the default could create two relays.
  const firstPort = Number(new URL(config.origin).port);
  for (let port = firstPort; port <= 65535; port++) {
    if (port !== firstPort && port >= RESERVED_FIRST && port <= RESERVED_LAST)
      continue;
    try {
      return await listen(port);
    } catch (error) {
      if (!isAddressInUse(error)) throw error;
      const origin = `http://127.0.0.1:${port}`;
      if (await authenticateRelay(config, credential, origin))
        return reuse(origin);
      if (starter === 'desktop' && port === firstPort) {
        const taken = await takeBack(origin, port);
        if (taken) return taken;
      }
    }
  }
  throw new Error('MCP_RELAY_PORTS_EXHAUSTED');

  /**
   * This installation's relay on its own address, started with other settings (a backend that
   * changed since a stdio bridge started it), would leave agents configured by address on a relay
   * no editor of these settings registers with. It gives the address back while it serves no
   * editor; a foreign listener, another installation, or a relay holding an editor keeps it.
   */
  async function takeBack(
    origin: string,
    port: number,
  ): Promise<LocalRelay | undefined> {
    const identity = await probeRelayIdentity(config, credential, origin);
    if (
      typeof identity !== 'object' ||
      (identity.current && identity.protocolVersion === RELAY_PROTOCOL_VERSION)
    )
      return undefined;
    const answer = await fetch(origin + '/relay/yield', {
      method: 'POST',
      headers: {
        authorization:
          'Bearer ' + relayYieldToken(credential, identity.relayId),
      },
      redirect: 'error',
      signal: AbortSignal.timeout(1500),
    }).catch(() => undefined);
    // An older relay without the endpoint answers 404 and stays where it is.
    if (answer?.status !== 200) return undefined;
    const deadline = Date.now() + YIELDED_PORT_MS;
    for (;;) {
      try {
        return await listen(port);
      } catch (error) {
        if (!isAddressInUse(error) || Date.now() >= deadline) {
          if (isAddressInUse(error)) return undefined;
          throw error;
        }
        await delay(25);
      }
    }
  }
}
