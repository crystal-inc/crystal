import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  type ReadResourceResult,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { isJsonObject, toolError } from '@repo/api-contracts/mcp-host/relay';
import type {
  McpCallContext,
  McpToolResult,
  JsonObject,
} from '@repo/api-contracts/mcp-host/relay';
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
export async function createMcpServer(
  runtime: DesignMcpRuntime,
  connectionId: string,
  signal: AbortSignal,
  initialCatalog?: McpToolCatalog,
): Promise<Server> {
  const initial =
    initialCatalog ?? (await runtime.describe({ connectionId, signal }));
  const mcp = new Server(
    { name: 'Crystal', version: '0.1.0' },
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
  mcp.setRequestHandler(ListToolsRequestSchema, async (_, extra) => {
    const described = await runtime.describe({
      connectionId,
      signal: extra.signal,
    });
    return { tools: described.tools };
  });
  mcp.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const args = request.params.arguments ?? {};
    if (!isJsonObject(args))
      return { ...toolError('Tool arguments must be a JSON object.') };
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
