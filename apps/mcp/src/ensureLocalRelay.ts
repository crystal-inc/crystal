import { realpath } from 'node:fs/promises';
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
import { retireOlderWorker } from './retireOlderWorker.js';

/**
 * The installations' own addresses: production at `MCP_LOCAL_PORT`, each dev slot just above it.
 * A relay that has to move skips them, so it never takes another installation's address.
 */
const RESERVED_FIRST = MCP_LOCAL_PORT;
const RESERVED_LAST = MCP_LOCAL_PORT + 64;
/** How long a relay that gave its address back may take to release the port. */
const YIELDED_PORT_MS = 3000;
/** How long an older worker asked to end may take to close its sessions and release the port. */
const RETIRED_PORT_MS = 5000;

export interface LocalRelay {
  readonly origin: string;
  readonly owned: boolean;
  close(): Promise<void>;
  /** Settles once an owned stdio relay gave its address back to the desktop and closed. */
  readonly yielded?: Promise<void>;
  /**
   * A desktop relay that could not take the installation's own address: `installation` while
   * this installation's own relay (an older build's, or one serving an editor) still holds it,
   * `other` while anything else does. The desktop keeps claiming it back (`claimLocalAddress`).
   */
  readonly awayFrom?: 'installation' | 'other';
}

const isAddressInUse = (error: unknown) =>
  isJsonObject(error) && error.code === 'EADDRINUSE';

type Listen = (port: number) => Promise<LocalRelay>;

function listener(
  config: LocalConfiguration,
  credential: string,
  onDescription: (catalog: ToolCatalog) => Promise<void>,
  dataDirectory: string | undefined,
  starter: 'desktop' | 'stdio',
): Listen {
  return async (port) => ({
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
}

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
  /** The desktop's connection file, as its stdio workers were started with it. */
  connectionPath?: string,
): Promise<LocalRelay> {
  const reuse = (origin: string): LocalRelay => ({
    origin,
    owned: false,
    close: async () => {},
  });
  const listen = listener(
    config,
    credential,
    onDescription,
    dataDirectory,
    starter,
  );
  // Native and stdio must start at the same saved candidate, even if its owner
  // stopped. Probing it and then binding the default could create two relays.
  const firstPort = Number(new URL(config.origin).port);
  let awayFrom: LocalRelay['awayFrom'];
  for (let port = firstPort; port <= 65535; port++) {
    if (port !== firstPort && port >= RESERVED_FIRST && port <= RESERVED_LAST)
      continue;
    try {
      const relay = await listen(port);
      return awayFrom ? { ...relay, awayFrom } : relay;
    } catch (error) {
      if (!isAddressInUse(error)) throw error;
      const origin = `http://127.0.0.1:${port}`;
      if (await authenticateRelay(config, credential, origin))
        return reuse(origin);
      if (starter === 'desktop' && port === firstPort) {
        const claim = await takeAddress(config, credential, listen, {
          connectionPath,
        });
        if (typeof claim === 'object') return claim;
        awayFrom = claim;
      }
    }
  }
  throw new Error('MCP_RELAY_PORTS_EXHAUSTED');
}

/**
 * The desktop, serving away from its own address, claims it back: the address is free, or held
 * by this installation's relay that gives it back or is an older build's worker. Answers the
 * relay now serving there, or who still holds it.
 */
export async function claimLocalAddress(
  config: LocalConfiguration,
  credential: string,
  onDescription: (catalog: ToolCatalog) => Promise<void>,
  dataDirectory: string | undefined,
  connectionPath: string,
  /** Relays this desktop already tried to end, so it asks the system only once for each. */
  retired: Set<string>,
): Promise<LocalRelay | 'installation' | 'other'> {
  const listen = listener(
    config,
    credential,
    onDescription,
    dataDirectory,
    'desktop',
  );
  try {
    return await listen(Number(new URL(config.origin).port));
  } catch (error) {
    if (!isAddressInUse(error)) throw error;
  }
  // Away from its address the desktop serves its editor elsewhere, so even a relay of these
  // settings there serves none, and gives the address back.
  return takeAddress(config, credential, listen, {
    connectionPath,
    evenCurrent: true,
    retired,
  });
}

/**
 * This installation's relay on its own address, started with other settings (a backend that
 * changed since a stdio bridge started it, or the relay protocol of the build before an update),
 * would leave agents configured by address on a relay no editor of these settings registers
 * with. It gives the address back while it serves no editor. A worker of a build before
 * `/relay/yield` cannot, and is ended instead (`retireOlderWorker`). A foreign listener, another
 * installation, or a relay holding an editor keeps it.
 */
async function takeAddress(
  config: LocalConfiguration,
  credential: string,
  listen: Listen,
  {
    connectionPath,
    evenCurrent = false,
    retired,
  }: { connectionPath?: string; evenCurrent?: boolean; retired?: Set<string> },
): Promise<LocalRelay | 'installation' | 'other'> {
  const origin = config.origin;
  const port = Number(new URL(origin).port);
  const identity = await probeRelayIdentity(config, credential, origin);
  if (identity === 'missing') {
    // It went away meanwhile.
    return (await rebind(listen, port, 0)) ?? 'other';
  }
  if (typeof identity !== 'object') return 'other';
  if (
    !evenCurrent &&
    identity.current &&
    identity.protocolVersion === RELAY_PROTOCOL_VERSION
  )
    return 'installation';
  const answer = await fetch(origin + '/relay/yield', {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + relayYieldToken(credential, identity.relayId),
    },
    redirect: 'error',
    signal: AbortSignal.timeout(1500),
  }).catch(() => undefined);
  if (answer?.status === 200)
    return (await rebind(listen, port, YIELDED_PORT_MS)) ?? 'installation';
  // Builds before the endpoint answer 404. Their worker is ended only when it is older: it proves
  // the key under another protocol or other settings, so no editor of this build can use it.
  if (
    answer?.status === 404 &&
    connectionPath &&
    (!identity.current ||
      identity.protocolVersion !== RELAY_PROTOCOL_VERSION) &&
    !retired?.has(identity.relayId)
  ) {
    retired?.add(identity.relayId);
    const paths = [connectionPath];
    const real = await realpath(connectionPath).catch(() => undefined);
    if (real && real !== connectionPath) paths.push(real);
    if (await retireOlderWorker(port, paths))
      return (await rebind(listen, port, RETIRED_PORT_MS)) ?? 'installation';
  }
  return 'installation';
}

/** Binds a port its holder is releasing, waiting up to `wait` ms for it. */
async function rebind(
  listen: Listen,
  port: number,
  wait: number,
): Promise<LocalRelay | undefined> {
  const deadline = Date.now() + wait;
  for (;;) {
    try {
      return await listen(port);
    } catch (error) {
      if (!isAddressInUse(error)) throw error;
      if (Date.now() >= deadline) return undefined;
      await delay(25);
    }
  }
}
