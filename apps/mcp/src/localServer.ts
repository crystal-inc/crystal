import { createServer } from 'node:http';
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
import { createHostBridge } from './hostBridge.js';
import { createHostAuthority } from './access.js';
import { createMcpRequestHandler } from './handleRequest.js';
import { relayClientToken } from './relayAuthentication.js';
import { RELAY_PROTOCOL_VERSION } from './relayProtocol.js';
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
}) {
  let origin = '';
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
    const path = new URL(request.url ?? '/', origin).pathname;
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
      const authorized =
        clientToken !== undefined &&
        timingSafeEqual(
          createHash('sha256')
            .update(request.headers.authorization ?? '')
            .digest(),
          createHash('sha256')
            .update('Bearer ' + clientToken)
            .digest(),
        );
      response.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          ok: true,
          ...(authorized || proof ? status : {}),
          ...(proof ? { proof } : {}),
        }),
      );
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
  return {
    origin,
    async close() {
      bridge.close();
      images.close();
      await handle.close();
      await new Promise<void>((resolve, reject) => {
        http.close((error) => (error ? reject(error) : resolve()));
        http.closeAllConnections();
      });
    },
  };
}
