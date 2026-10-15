import { createInterface } from 'node:readline';
import { dirname, join, resolve } from 'node:path';
import {
  isJsonObject,
  MCP_LOCAL_PORT,
} from '@repo/api-contracts/mcp-host/relay';
import {
  configureLocalClients,
  localClientCredential,
} from './clientConfiguration.js';
import { startLocalServer } from './localServer.js';
import { ensureLocalRelay } from './ensureLocalRelay.js';
import {
  writePrivateJson,
  writeCatalog,
  readLocalConfiguration,
  type LocalConfiguration,
  type ToolCatalog,
} from './localConfiguration.js';
import { startStdio } from './stdio.js';

async function start() {
  if (process.argv.includes('--stdio')) {
    const path = process.argv[process.argv.indexOf('--connection') + 1];
    if (!process.argv.includes('--connection') || !path)
      throw new Error('MCP_CONNECTION_MISSING');
    return startStdio(path);
  }
  const native = process.argv.includes('--native');
  let apiOrigin = process.env.CRYSTAL_API_ORIGIN;
  let hostOrigins = (process.env.CRYSTAL_MCP_HOST_ORIGINS ?? '')
    .split(',')
    .filter(Boolean);
  let credential = process.env.CRYSTAL_MCP_CLIENT_TOKEN;
  let port = Number(process.env.CRYSTAL_MCP_PORT ?? MCP_LOCAL_PORT);
  let configuration: LocalConfiguration | undefined;
  let connectionPath: string | undefined;
  let previousOrigin: string | undefined;
  if (native) {
    const lines = createInterface({ input: process.stdin });
    const input: unknown = await new Promise<string>((resolve, reject) => {
      lines.once('line', resolve);
      lines.once('close', () => reject(new Error('MCP_STARTUP_INPUT_MISSING')));
    }).then((line) => JSON.parse(line));
    lines.close();
    if (
      !isJsonObject(input) ||
      typeof input.apiOrigin !== 'string' ||
      typeof input.hostOrigin !== 'string' ||
      typeof input.dataDirectory !== 'string'
    )
      throw new Error('MCP_STARTUP_INPUT_INVALID');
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
    credential = await localClientCredential(input.dataDirectory);
    port = typeof input.port === 'number' ? input.port : MCP_LOCAL_PORT;
    connectionPath = join(input.dataDirectory, 'connection.json');
    if (input.port === undefined) {
      // This is a discovery hint, not authority; ensureLocalRelay authenticates
      // the live relay and checks its backend and allowed editor origins.
      const previous = await readLocalConfiguration(connectionPath).catch(
        () => undefined,
      );
      previousOrigin = previous?.origin;
    }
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
  const server = configuration
    ? await ensureLocalRelay(
        configuration,
        credential!,
        saveCatalog,
        previousOrigin,
      )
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
    void server.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
  if (native) {
    process.stdin.once('end', close);
    process.stdin.resume();
    await writePrivateJson(connectionPath!, {
      ...configuration,
      origin: server.origin,
    });
    const clients = await configureLocalClients(
      resolve(process.argv[1]!),
      connectionPath!,
    );
    process.stdout.write(
      JSON.stringify({ origin: server.origin, clients }) + '\n',
    );
  } else process.stdout.write(`Crystal MCP ready at ${server.origin}/mcp\n`);
}

void start().catch(() => {
  // Startup input and client configuration contain credentials.
  process.stderr.write('Crystal MCP startup failed.\n');
  process.exit(1);
});
