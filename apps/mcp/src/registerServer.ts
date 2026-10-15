import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { isJsonObject, toolError } from '@repo/api-contracts/mcp-host/relay';
import type {
  McpCallContext,
  McpToolResult,
  JsonObject,
} from '@repo/api-contracts/mcp-host/relay';
export interface DesignMcpRuntime {
  describe(
    context: McpCallContext,
  ): Promise<{ tools: Tool[]; instructions: string }>;
  call(
    name: string,
    input: JsonObject,
    context: McpCallContext,
  ): Promise<McpToolResult>;
}
export async function createMcpServer(
  runtime: DesignMcpRuntime,
  connectionId: string,
  signal: AbortSignal,
  initialCatalog?: { tools: Tool[]; instructions: string },
): Promise<Server> {
  const initial =
    initialCatalog ?? (await runtime.describe({ connectionId, signal }));
  const mcp = new Server(
    { name: 'Crystal', version: '0.1.0' },
    { instructions: initial.instructions, capabilities: { tools: {} } },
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
    return {
      ...(await runtime.call(request.params.name, args, {
        connectionId,
        signal: extra.signal,
      })),
    };
  });
  return mcp;
}
