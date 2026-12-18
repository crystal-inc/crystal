import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFileResourceRuntime } from './fileResources.js';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  catalogWithoutEditor,
  type ToolCatalog,
} from './localConfiguration.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { isJsonObject, McpToolError } from '@repo/api-contracts/mcp-host/relay';
import { mcpSetupClientSchema } from '@repo/api-contracts/mcp-host/client-setup';
import { createHostBridge } from './hostBridge.js';
import { createHostAuthority } from './access.js';
import { createMcpRequestHandler } from './handleRequest.js';
import {
  OBSERVED_CLIENTS_PATH,
  relayClientToken,
  relayYieldToken,
} from './relayAuthentication.js';
import { RELAY_PROTOCOL_VERSION } from './relayProtocol.js';

/** The request names this relay's own loopback address, by IP or as `localhost`. */
function sameLoopbackHost(host: string | undefined, origin: string): boolean {
  if (!host || !origin) return false;
  const { port } = new URL(origin);
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

export async function startLocalServer(options: {
  port: number;
  dataDirectory?: string;
  apiOrigin?: string;
  hostOrigins: readonly string[];
  credential?: string;
  allowUnauthenticated?: boolean;
  /** Agents may connect by address alone (`createMcpRequestHandler`). */
  allowAnonymous?: boolean;
  onDescription?: (catalog: ToolCatalog) => Promise<void>;
  /**
   * A stdio bridge's relay: it gives its address back (`POST /relay/yield`) to this
   * installation's desktop start with other settings, while no editor is registered here.
   */
  yieldable?: boolean;
}) {
  let origin = '';
  let closed: Promise<void> | undefined;
  let announceYield = () => {};
  const yielded = new Promise<void>((resolve) => {
    announceYield = resolve;
  });
  const bridge = createHostBridge({
    origin: () => origin,
    allowedOrigins: () => options.hostOrigins,
    verify: createHostAuthority(() => options.apiOrigin),
    localCredential: options.credential,
    // An agent that listed tools before the editor connected or changed file learns they changed.
    onToolsChanged: () => handle.toolsChanged(),
  });
  const clientToken = options.credential
    ? relayClientToken(options.credential, bridge.relayId)
    : undefined;
  const hasRelayBearer = (authorization: string | undefined) =>
    clientToken !== undefined &&
    timingSafeEqual(
      createHash('sha256')
        .update(authorization ?? '')
        .digest(),
      createHash('sha256')
        .update('Bearer ' + clientToken)
        .digest(),
    );
  const images = createFileResourceRuntime(
    {
      async describe(context) {
        const result = await bridge.execution.execute(
          '__describe',
          {},
          context,
        );
        if (result.isError)
          throw new McpToolError(
            result.content[0]?.type === 'text'
              ? result.content[0].text
              : 'Crystal tools are unavailable.',
          );
        const described = result.structuredContent;
        if (!described || !Array.isArray(described.tools))
          throw new McpToolError('Invalid Crystal tool catalog.');
        const tools: Tool[] = described.tools.map((entry) => {
          if (
            !isJsonObject(entry) ||
            typeof entry.name !== 'string' ||
            typeof entry.description !== 'string' ||
            !isJsonObject(entry.inputJsonSchema)
          )
            throw new McpToolError('Invalid Crystal tool definition.');
          return {
            name: entry.name,
            description: entry.description,
            inputSchema: { ...entry.inputJsonSchema, type: 'object' },
            annotations: { readOnlyHint: entry.readOnly === true },
          };
        });
        const catalog = {
          tools,
          instructions:
            typeof described.instructions === 'string'
              ? described.instructions
              : '',
        };
        await options.onDescription?.(catalog);
        return catalog;
      },
      call: (name, input, context) =>
        bridge.execution.execute(name, input, context),
    },
    join(
      options.dataDirectory ?? join(tmpdir(), 'crystal-mcp-' + bridge.relayId),
      'image-artifacts',
    ),
  );
  const handle = createMcpRequestHandler(images.runtime, {
    // The relay runs on the user's machine: an agent's asset paths are read here.
    localAssets: 'client-roots',
    origin: () => origin,
    credential: () => clientToken,
    allowUnauthenticated: options.allowUnauthenticated === true,
    allowAnonymous: options.allowAnonymous === true,
    catalogWithoutEditor: () => catalogWithoutEditor(options.dataDirectory),
    onAnonymousConnection: (connectionId) =>
      bridge.followCurrentHost(connectionId),
    onConnectionClosed(connectionId) {
      images.releaseConnection(connectionId);
      void bridge.releaseConnection(connectionId);
    },
  });
  const http = createServer((request, response) => {
    const url = new URL(request.url ?? '/', origin);
    const path = url.pathname;
    if (path === OBSERVED_CLIENTS_PATH) {
      if (
        (request.method !== 'GET' && request.method !== 'DELETE') ||
        !sameLoopbackHost(request.headers.host, origin) ||
        request.headers.origin !== undefined ||
        !hasRelayBearer(request.headers.authorization)
      ) {
        response.writeHead(403).end();
        return;
      }
      if (request.method === 'DELETE') {
        const client = mcpSetupClientSchema.safeParse(
          url.searchParams.get('client'),
        );
        if (!client.success) {
          response.writeHead(400).end();
          return;
        }
        handle.forgetObservedClient(client.data);
        response.writeHead(204).end();
        return;
      }
      response
        .writeHead(200, {
          'content-type': 'application/json',
          'cache-control': 'no-store',
        })
        .end(JSON.stringify({ observedClients: handle.observedClients() }));
      return;
    }
    // Agents on this Mac connect by address alone, as to any local design tool. A rebinding
    // page cannot make its request name this loopback host.
    if (path === '/mcp' && !sameLoopbackHost(request.headers.host, origin)) {
      response.writeHead(421).end();
      return;
    }
    const work =
      path === '/mcp'
        ? handle(request, response)
        : path.startsWith('/host/')
          ? bridge.handle(path, request, response)
          : undefined;
    if (path === '/health') {
      const challenge = new URL(request.url ?? '/', origin).searchParams.get(
        'challenge',
      );
      const status = {
        origin,
        apiOrigin: options.apiOrigin,
        hostOrigins: options.hostOrigins,
        relayId: bridge.relayId,
        protocolVersion: RELAY_PROTOCOL_VERSION,
      };
      const proof =
        options.credential && challenge && /^[\w-]{43}$/.test(challenge)
          ? createHmac('sha256', options.credential)
              .update(challenge + '\n' + JSON.stringify(status))
              .digest('base64url')
          : undefined;
      const authorized = hasRelayBearer(request.headers.authorization);
      response.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          ok: true,
          ...(authorized || proof ? status : {}),
          ...(proof ? { proof } : {}),
        }),
      );
      return;
    }
    if (path === '/relay/yield') {
      yieldAddress(request, response);
      return;
    }
    if (!work) {
      response.writeHead(404).end();
      return;
    }
    void work.catch((error) => {
      process.stderr.write(`Crystal MCP request failed: ${String(error)}\n`);
      if (!response.headersSent) response.writeHead(500);
      if (!response.writableEnded) response.end();
    });
  });
  try {
    await new Promise<void>((resolve, reject) => {
      http.once('error', reject);
      http.listen(options.port, '127.0.0.1', () => {
        const address = http.address();
        if (!address || typeof address === 'string')
          return reject(new Error('MCP_LISTEN_FAILED'));
        origin = `http://127.0.0.1:${address.port}`;
        http.removeListener('error', reject);
        resolve();
      });
    });
  } catch (error) {
    bridge.close();
    images.close();
    await handle.close();
    throw error;
  }
  function close() {
    closed ??= (async () => {
      bridge.close();
      images.close();
      await handle.close();
      await new Promise<void>((resolve, reject) => {
        http.close((error) => (error ? reject(error) : resolve()));
        http.closeAllConnections();
      });
    })();
    return closed;
  }
  /**
   * This installation's desktop, started with other settings (another backend), takes the
   * address back from a stdio bridge's relay that serves no editor, so agents configured by
   * address reach the desktop there: their next request is answered 404 and they initialize again.
   * A listener of another installation never proves the credential, so it is never asked.
   */
  function yieldAddress(request: IncomingMessage, response: ServerResponse) {
    if (
      !options.yieldable ||
      !options.credential ||
      request.method !== 'POST' ||
      !sameLoopbackHost(request.headers.host, origin) ||
      request.headers.origin !== undefined
    ) {
      response.writeHead(404).end();
      return;
    }
    const expected = createHash('sha256')
      .update('Bearer ' + relayYieldToken(options.credential, bridge.relayId))
      .digest();
    const received = createHash('sha256')
      .update(request.headers.authorization ?? '')
      .digest();
    if (!timingSafeEqual(expected, received)) {
      response.writeHead(401).end();
      return;
    }
    // An editor registered here holds this relay, and every call in flight goes through it.
    if (bridge.serving() || closed) {
      response.writeHead(409).end();
      return;
    }
    response.once('finish', () => {
      void close().finally(announceYield);
    });
    response
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ yielded: true }));
  }
  return {
    origin,
    close,
    /** Settles once this relay gave its address back and closed (`yieldable`). */
    yielded,
  };
}
