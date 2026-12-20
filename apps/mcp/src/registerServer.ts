import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  type ReadResourceResult,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import {
  isJsonObject,
  McpToolError,
  toolError,
  type McpCallContext,
  type McpToolResult,
  type JsonObject,
} from '@repo/api-contracts/mcp-host/relay';
import { fileURLToPath } from 'node:url';
import {
  editTakesUnreadAssets,
  homeDirectoryRoots,
  readLocalAssets,
  type LocalAssetPolicy,
} from './localAssets.js';
import { withResultSizes } from './resultSizes.js';

export {
  homeDirectoryRoots,
  readLocalAssets,
  type LocalAssetPolicy,
} from './localAssets.js';
/** What an MCP client is told the server offers: its tools and how to use them. */
export interface McpToolCatalog {
  tools: Tool[];
  instructions: string;
}
/** A tool call's context, plus the JSON-RPC request it answers. */
export interface DesignMcpCallContext extends McpCallContext {
  readonly request?: {
    readonly id: string | number;
    /** The `_meta` the client attached to `tools/call`, if any. */
    readonly meta?: Readonly<Record<string, unknown>>;
  };
}
export interface DesignMcpRuntime {
  readResource?(
    uri: string,
    context: McpCallContext,
  ): Promise<ReadResourceResult>;
  describe(context: McpCallContext): Promise<McpToolCatalog>;
  call(
    name: string,
    input: JsonObject,
    context: DesignMcpCallContext,
  ): Promise<McpToolResult>;
}
export interface McpServerOptions {
  /**
   * Whether, and from where, an `edit` `asset` op's `path` or `url` is read on
   * this machine. `'client-roots'`: inside the directories the agent's client
   * declares as its roots, else the user's home. Omitted: nothing is read, and
   * the op reaches the tools as the agent wrote it (a server must never read
   * its own disk for an agent).
   */
  readonly localAssets?: LocalAssetPolicy | 'client-roots';
}

export async function createMcpServer(
  runtime: DesignMcpRuntime,
  connectionId: string,
  signal: AbortSignal,
  initialCatalog?: McpToolCatalog,
  options: McpServerOptions = {},
): Promise<Server> {
  const initial =
    initialCatalog ?? (await runtime.describe({ connectionId, signal }));
  const mcp = new Server(
    {
      name: 'Crystal',
      version: '0.1.0',
      icons: [
        {
          src: 'https://crystal.design/icon.svg',
          mimeType: 'image/svg+xml',
          sizes: ['any'],
        },
      ],
    },
    {
      instructions: initial.instructions,
      capabilities: {
        // The tools can change under an open session: an agent that started before the editor
        // first described them is told once they are there.
        tools: { listChanged: true },
        ...(runtime.readResource ? { resources: {} } : {}),
      },
    },
  );
  // Whether the tools the agent was last shown skip an unreadable asset op
  // on their own (older tools refuse the whole call instead).
  let unreadOps = editTakesUnreadAssets(initial.tools);
  mcp.setRequestHandler(ListToolsRequestSchema, async (_, extra) => {
    const described = await runtime.describe({
      connectionId,
      signal: extra.signal,
    });
    unreadOps = editTakesUnreadAssets(described.tools);
    return { tools: withResultSizes(described.tools) };
  });
  // The client's own working directories, when it declares them.
  const assets: LocalAssetPolicy | undefined =
    options.localAssets === 'client-roots'
      ? {
          async roots(requestSignal) {
            if (!mcp.getClientCapabilities()?.roots)
              return homeDirectoryRoots();
            const listed = await mcp
              .listRoots(undefined, { signal: requestSignal, timeout: 5_000 })
              .catch(() => null);
            return (listed?.roots ?? []).flatMap((root) => {
              try {
                return root.uri.startsWith('file:')
                  ? [fileURLToPath(root.uri)]
                  : [];
              } catch {
                return [];
              }
            });
          },
        }
      : options.localAssets;
  mcp.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const raw = request.params.arguments ?? {};
    if (!isJsonObject(raw))
      return { ...toolError('Tool arguments must be a JSON object.') };
    let args: JsonObject = raw;
    try {
      if (assets)
        args = await readLocalAssets(
          request.params.name,
          raw,
          assets,
          extra.signal,
          { unreadOps },
        );
    } catch (error) {
      if (error instanceof McpToolError) return { ...toolError(error.message) };
      throw error;
    }
    const meta = request.params._meta;
    return {
      ...(await runtime.call(request.params.name, args, {
        connectionId,
        signal: extra.signal,
        request: { id: extra.requestId, ...(meta ? { meta } : {}) },
      })),
    };
  });
  if (runtime.readResource) {
    // Image resources are advertised in tool results and remain scoped to that
    // connection. They need no installation-wide discovery catalogue.
    mcp.setRequestHandler(ListResourcesRequestSchema, async () => ({
      resources: [],
    }));
    const readResource = runtime.readResource.bind(runtime);
    mcp.setRequestHandler(ReadResourceRequestSchema, (request, extra) =>
      readResource(request.params.uri, { connectionId, signal: extra.signal }),
    );
  }
  return mcp;
}
