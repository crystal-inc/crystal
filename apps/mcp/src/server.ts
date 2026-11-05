import { createInterface, type Interface } from 'node:readline';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isJsonObject,
  MCP_LOCAL_PORT,
} from '@repo/api-contracts/mcp-host/relay';
import { configureLocalClients } from './clientConfiguration.js';
import { startLocalServer } from './localServer.js';
import {
  acquireLocalRelay,
  publishLocalRelay,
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
import { authenticateRelay } from './relayAuthentication.js';
import { signLocalHostAuthorization } from './localHostAuthorization.js';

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
  let configureClients = true;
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
    if (
      input.configureClients !== undefined &&
      typeof input.configureClients !== 'boolean'
    )
      throw new Error('MCP_STARTUP_INPUT_INVALID');
    configureClients = input.configureClients !== false;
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
    port = typeof input.port === 'number' ? input.port : MCP_LOCAL_PORT;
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
    const clients = configureClients
      ? await configureLocalClients(
          resolve(process.argv[1]!),
          connectionPath!,
          clientName!,
        )
      : [];
    process.stdout.write(
      JSON.stringify({ origin: server.origin, clients }) + '\n',
    );
    // The desktop asks again after losing its host connection. Its helper may
    // still be alive while a borrowed stdio-owned relay has exited or moved.
    let refreshing = Promise.resolve();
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
              if (binding.relayOrigin === localRelay!.origin)
                await publishLocalRelay(connectionPath!, localRelay!.config);
              process.stdout.write(
                JSON.stringify({ id: request.id, result }) + '\n',
              );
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
          if (!localRelay!.owned) {
            localRelay = await acquireLocalRelay(connectionPath!, saveCatalog, {
              configuration: configuration!,
              useSavedOrigin: true,
            });
          } else {
            // Keep this owned listener and its callers alive, but make it
            // discoverable again when the desktop reconnects its workspace.
            await publishLocalRelay(connectionPath!, localRelay!.config);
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
