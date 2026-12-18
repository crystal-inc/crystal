import { createInterface, type Interface } from 'node:readline';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isJsonObject,
  MCP_LOCAL_PORT,
} from '@repo/api-contracts/mcp-host/relay';
import {
  configureLocalClients,
  disconnectLocalClient,
  followLocalClientAddresses,
  inspectLocalClients,
  localServerEntry,
  searchPlaces,
  type SearchPlaces,
} from './clientConfiguration.js';
import {
  MCP_SETUP_CLIENTS,
  mcpSetupClientSchema,
  type McpClientConfiguration,
  type McpServerEntry,
  type McpSetupClient,
} from '@repo/api-contracts/mcp-host/client-setup';

/**
 * The clients of a choice this build knows. A choice is the device's, kept across updates, so it
 * may name a client a newer build added; that one is left to the build that knows it.
 */
function knownClients(value: unknown): McpSetupClient[] {
  if (!Array.isArray(value) || value.length > 256)
    throw new Error('MCP_PROCESS_INPUT_INVALID');
  return value.filter((client): client is McpSetupClient =>
    (MCP_SETUP_CLIENTS as readonly unknown[]).includes(client),
  );
}

const paths = (value: unknown, limit: number): string[] => {
  if (
    !Array.isArray(value) ||
    value.length > limit ||
    !value.every((path) => typeof path === 'string' && path.length <= 4096)
  )
    throw new Error('MCP_STARTUP_INPUT_INVALID');
  return value as string[];
};

function parseSearchPlaces(value: unknown): SearchPlaces {
  if (!isJsonObject(value)) throw new Error('MCP_STARTUP_INPUT_INVALID');
  return {
    applications: paths(value.applications, 16),
    commands: paths(value.commands, 64),
  };
}
import { startLocalServer } from './localServer.js';
import {
  acquireLocalRelay,
  publishLocalRelay,
  reclaimLocalRelay,
} from './localRelayConnection.js';
import {
  writeCatalog,
  type LocalConfiguration,
  type ToolCatalog,
} from './localConfiguration.js';
import { startStdio } from './stdio.js';
import { startReloadableStdio } from './reloadableStdio.js';
import {
  mcpHostBindingSchema,
  localMcpHostScopeSchema,
} from '@repo/api-contracts/mcp-host/authority';
import {
  authenticateRelay,
  forgetObservedRelayClient,
  readObservedRelayClients,
} from './relayAuthentication.js';
import { signLocalHostAuthorization } from './localHostAuthorization.js';

/** How often a desktop away from its own address tries to take it back. */
const RECLAIM_MS = 2000;

async function start() {
  if (process.argv.includes('--stdio')) {
    const path = process.argv[process.argv.indexOf('--connection') + 1];
    if (!process.argv.includes('--connection') || !path)
      throw new Error('MCP_CONNECTION_MISSING');
    if (
      await startReloadableStdio(path, dirname(fileURLToPath(import.meta.url)))
    )
      return;
    return startStdio(path);
  }
  const native = process.argv.includes('--native');
  let apiOrigin = process.env.CRYSTAL_API_ORIGIN;
  let hostOrigins = (process.env.CRYSTAL_MCP_HOST_ORIGINS ?? '')
    .split(',')
    .filter(Boolean);
  const credential = process.env.CRYSTAL_MCP_CLIENT_TOKEN;
  let port = Number(process.env.CRYSTAL_MCP_PORT ?? MCP_LOCAL_PORT);
  // An isolated run (E2E, `configureClients: false`) never touches client configurations.
  // Otherwise a start keeps Crystal's existing entries working and adds none.
  let isolated = false;
  let places: SearchPlaces = searchPlaces();
  let configuration: LocalConfiguration | undefined;
  let connectionPath: string | undefined;
  let nativeLines: Interface | undefined;
  let clientName: string | undefined;
  let useSavedOrigin = true;
  if (native) {
    const lines = createInterface({ input: process.stdin });
    nativeLines = lines;
    const input: unknown = await new Promise<string>((resolve, reject) => {
      lines.once('line', resolve);
      lines.once('close', () => reject(new Error('MCP_STARTUP_INPUT_MISSING')));
    }).then((line) => JSON.parse(line));
    if (
      !isJsonObject(input) ||
      typeof input.apiOrigin !== 'string' ||
      typeof input.hostOrigin !== 'string' ||
      typeof input.dataDirectory !== 'string' ||
      typeof input.clientName !== 'string'
    )
      throw new Error('MCP_STARTUP_INPUT_INVALID');
    if (input.configureClients === false) isolated = true;
    // Where to look for installed apps; the shell leaves it to the defaults, a test confines it.
    if (input.searchPlaces !== undefined)
      places = parseSearchPlaces(input.searchPlaces);
    const backend = new URL(input.apiOrigin);
    if (
      backend.username ||
      backend.password ||
      (backend.protocol !== 'https:' &&
        !(
          backend.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(backend.hostname)
        ))
    )
      throw new Error('MCP_API_ORIGIN_INVALID');
    apiOrigin = backend.origin;
    hostOrigins = [input.hostOrigin];
    if (typeof input.webOrigin === 'string') {
      const web = new URL(input.webOrigin);
      if (
        input.webOrigin !== web.origin ||
        !['http:', 'https:'].includes(web.protocol)
      )
        throw new Error('MCP_WEB_ORIGIN_INVALID');
      hostOrigins.push(web.origin);
    }
    if (
      input.defaultPort !== undefined &&
      (typeof input.defaultPort !== 'number' ||
        !Number.isInteger(input.defaultPort) ||
        input.defaultPort < 1024 ||
        input.defaultPort > 65535)
    )
      throw new Error('MCP_STARTUP_INPUT_INVALID');
    // Each installation has its own address, so agents can keep one URL for it; a relay that
    // found its port taken by something else moves on, and keeps its saved address after.
    port =
      typeof input.port === 'number'
        ? input.port
        : typeof input.defaultPort === 'number'
          ? input.defaultPort
          : MCP_LOCAL_PORT;
    connectionPath = join(input.dataDirectory, 'connection.json');
    clientName = input.clientName;
    useSavedOrigin = input.port === undefined;
    configuration = {
      apiOrigin,
      hostOrigins,
      origin: `http://127.0.0.1:${port}`,
      ...(typeof input.applicationPath === 'string'
        ? { applicationPath: input.applicationPath }
        : {}),
      // Lets a stdio client that has to move the relay keep agent apps pointing at it.
      ...(!isolated && typeof clientName === 'string' ? { clientName } : {}),
    };
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error('MCP_PORT_INVALID');
  const saveCatalog = (catalog: ToolCatalog) =>
    writeCatalog(dirname(connectionPath!), catalog);
  let localRelay: Awaited<ReturnType<typeof acquireLocalRelay>> | undefined;
  const server = configuration
    ? (localRelay = await acquireLocalRelay(connectionPath!, saveCatalog, {
        configuration,
        useSavedOrigin,
      }))
    : await startLocalServer({
        apiOrigin,
        hostOrigins,
        credential,
        port,
        allowUnauthenticated:
          !native && process.env.CRYSTAL_MCP_NO_AUTH === '1',
      });
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    void (localRelay ?? server).close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
  if (native) {
    process.stdin.once('end', close);
    process.stdin.resume();
    // An isolated run has no entry: it never touches client configurations. The entry follows
    // the relay this process uses, which a resolve can move. While this installation's own relay
    // holds the address, agent apps stay there: the desktop takes it back, and a running agent
    // keeps the address it started with.
    const entryFor = (): McpServerEntry | undefined =>
      isolated
        ? undefined
        : localServerEntry(
            resolve(process.argv[1]!),
            connectionPath!,
            clientName!,
            localRelay!.awayFrom === 'installation'
              ? configuration!.origin
              : localRelay!.origin,
          );
    const entry = entryFor();
    // Agent apps connected by address follow the relay this process uses: when it moved, or when
    // another process (an older stdio bridge) moved discovery and the apps away from it.
    const followRelay = async () => {
      const current = entryFor();
      if (current)
        await followLocalClientAddresses(current, connectionPath!).catch(
          () => undefined,
        );
    };
    // A start only keeps the entries already in clients working (a moved port, an older bridge).
    // It never writes a new one: the user's choice is applied once, through the control pipe, so
    // an entry the user removed from an app afterwards stays removed.
    // The relay is ready before any client file is touched, so a slow or locked configuration
    // never holds the desktop's start; control requests wait behind the repair.
    const clients: McpClientConfiguration[] = [];
    process.stdout.write(
      JSON.stringify({ origin: server.origin, clients }) + '\n',
    );
    // Away from its own address, the desktop takes it back as soon as it frees up (nothing
    // announces a port's release, so it tries again) and moves its editor and stdio clients
    // there: the editor resolves again once the relay it used closes.
    const retired = new Set<string>();
    const reclaim = async () => {
      const away = localRelay!;
      if (closing || !away.owned || !away.awayFrom) return;
      const claim = await reclaimLocalRelay(
        connectionPath!,
        saveCatalog,
        configuration!,
        retired,
      ).catch(() => undefined);
      if (claim === undefined) return;
      if (typeof claim === 'string') {
        if (claim === away.awayFrom) return;
        localRelay = { ...away, awayFrom: claim };
        await followRelay();
        return;
      }
      if (closing) {
        await claim.close();
        return;
      }
      localRelay = claim;
      await away.close().catch(() => undefined);
      await followRelay();
    };
    // The desktop asks again after losing its host connection. Its helper may
    // still be alive while a borrowed stdio-owned relay has exited or moved.
    let refreshing: Promise<unknown> =
      isolated || !entry
        ? Promise.resolve()
        : configureLocalClients(
            entry,
            connectionPath!,
            'existing',
            places,
          ).catch(() => undefined);
    // One attempt can outlast the period (the installation lock, probes, a worker closing), so
    // ticks never pile up in front of the editor's control requests.
    let reclaimQueued = false;
    setInterval(() => {
      if (reclaimQueued) return;
      reclaimQueued = true;
      refreshing = refreshing
        .then(reclaim)
        .catch(() => undefined)
        .finally(() => {
          reclaimQueued = false;
        });
    }, RECLAIM_MS).unref();
    nativeLines!.on('line', (line) => {
      refreshing = refreshing
        .then(async () => {
          if (closing) return;
          const request: unknown = JSON.parse(line);
          if (!isJsonObject(request))
            throw new Error('MCP_PROCESS_INPUT_INVALID');
          if (request.action === 'authorize-local-host') {
            if (
              typeof request.id !== 'string' ||
              !mcpHostBindingSchema.shape.hostId.safeParse(request.id).success
            )
              throw new Error('MCP_PROCESS_INPUT_INVALID');
            try {
              if (
                Object.keys(request).some(
                  (key) =>
                    !['id', 'action', 'binding', 'scope', 'expiresAt'].includes(
                      key,
                    ),
                )
              )
                throw new Error('MCP_PROCESS_INPUT_INVALID');
              const binding = mcpHostBindingSchema.parse(request.binding);
              const scope = localMcpHostScopeSchema.parse(request.scope);
              if (typeof request.expiresAt !== 'number')
                throw new Error('MCP_PROCESS_INPUT_INVALID');
              const identity = await authenticateRelay(
                localRelay!.config,
                localRelay!.credential,
                binding.relayOrigin,
              );
              if (!identity || identity.relayId !== binding.relayId)
                throw new Error('MCP_RELAY_IDENTITY_FAILED');
              const result = signLocalHostAuthorization(
                localRelay!.credential,
                binding,
                scope,
                request.expiresAt,
              );
              // Registration and renewals identify the relay actually used by
              // the desktop, even if an empty stdio relay displaced discovery.
              const displaced =
                binding.relayOrigin === localRelay!.origin &&
                (await publishLocalRelay(connectionPath!, localRelay!.config));
              process.stdout.write(
                JSON.stringify({ id: request.id, result }) + '\n',
              );
              // The answer goes first: agent apps follow after, never holding the editor.
              if (displaced) await followRelay();
            } catch {
              process.stdout.write(
                JSON.stringify({
                  id: request.id,
                  error: 'MCP_LOCAL_AUTHORIZATION_FAILED',
                }) + '\n',
              );
            }
            return;
          }
          if (
            request.action === 'inspect-clients' ||
            request.action === 'list-observed-clients' ||
            request.action === 'configure-clients' ||
            request.action === 'disconnect-client'
          ) {
            if (
              typeof request.id !== 'string' ||
              !mcpHostBindingSchema.shape.hostId.safeParse(request.id).success
            )
              throw new Error('MCP_PROCESS_INPUT_INVALID');
            try {
              const allowed = ['id', 'action'];
              if (request.action === 'configure-clients')
                allowed.push('clients');
              if (request.action === 'disconnect-client')
                allowed.push('client');
              if (Object.keys(request).some((key) => !allowed.includes(key)))
                throw new Error('MCP_PROCESS_INPUT_INVALID');
              const current = entryFor();
              if (!current) throw new Error('MCP_CLIENT_SETUP_UNAVAILABLE');
              if (request.action === 'disconnect-client') {
                const client = mcpSetupClientSchema.parse(request.client);
                await disconnectLocalClient(current, connectionPath!, client);
                // The configuration write succeeded even if its relay disappeared meanwhile.
                await forgetObservedRelayClient(
                  localRelay!.config,
                  localRelay!.credential,
                  client,
                ).catch(() => undefined);
                process.stdout.write(
                  JSON.stringify({
                    id: request.id,
                    result: { clients: [{ client, status: 'disconnected' }] },
                  }) + '\n',
                );
                return;
              }
              const result =
                request.action === 'inspect-clients'
                  ? {
                      entry: current,
                      clients: await inspectLocalClients(
                        current,
                        connectionPath!,
                        places,
                      ),
                    }
                  : request.action === 'list-observed-clients'
                    ? {
                        observedClients: await readObservedRelayClients(
                          localRelay!.config,
                          localRelay!.credential,
                        ),
                      }
                    : {
                        clients: await configureLocalClients(
                          current,
                          connectionPath!,
                          knownClients(request.clients),
                          places,
                        ),
                      };
              process.stdout.write(
                JSON.stringify({ id: request.id, result }) + '\n',
              );
            } catch {
              process.stdout.write(
                JSON.stringify({
                  id: request.id,
                  error: 'MCP_CLIENT_SETUP_FAILED',
                }) + '\n',
              );
            }
            return;
          }
          if (
            request.action !== 'resolve' ||
            Object.keys(request).some(
              (key) => !['id', 'action'].includes(key),
            ) ||
            (request.id !== undefined &&
              (typeof request.id !== 'string' ||
                !mcpHostBindingSchema.shape.hostId.safeParse(request.id)
                  .success))
          )
            throw new Error('MCP_PROCESS_INPUT_INVALID');
          if (localRelay!.awayFrom) await reclaim();
          if (!localRelay!.owned) {
            const previous = localRelay!.origin;
            localRelay = await acquireLocalRelay(connectionPath!, saveCatalog, {
              configuration: configuration!,
              useSavedOrigin: true,
            });
            // A borrowed relay that went away leaves agent apps at its address.
            if (localRelay.origin !== previous) await followRelay();
          } else {
            // Keep this owned listener and its callers alive, but make it
            // discoverable again when the desktop reconnects its workspace.
            if (await publishLocalRelay(connectionPath!, localRelay!.config))
              await followRelay();
          }
          const result = { origin: localRelay!.origin, clients };
          process.stdout.write(
            JSON.stringify(request.id ? { id: request.id, result } : result) +
              '\n',
          );
        })
        .catch(close);
    });
  } else process.stdout.write(`Crystal MCP ready at ${server.origin}/mcp\n`);
}

void start().catch(() => {
  // Startup input and client configuration contain credentials.
  process.stderr.write('Crystal MCP startup failed.\n');
  process.exit(1);
});
