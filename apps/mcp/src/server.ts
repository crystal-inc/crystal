import { createServer } from 'node:http';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { isJsonObject, McpToolError } from '@repo/api-contracts/mcp-host/relay';
import { createHostBridge } from './hostBridge.js';
import { createHostAuthority } from './access.js';
import { createMcpRequestHandler } from './handleRequest.js';
const port = Number(process.env.CRYSTAL_MCP_PORT ?? 7318);
const origin = `http://127.0.0.1:${port}`;
const bridge = createHostBridge({
  origin: () => origin,
  allowedOrigins: () =>
    (process.env.CRYSTAL_MCP_HOST_ORIGINS ?? '').split(',').filter(Boolean),
  verify: createHostAuthority(() => process.env.CRYSTAL_API_ORIGIN),
});
const handle = createMcpRequestHandler(
  {
    async describe(context) {
      const result = await bridge.execution.execute('__describe', {}, context);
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
      return {
        tools,
        instructions:
          typeof described.instructions === 'string'
            ? described.instructions
            : '',
      };
    },
    call: (name, input, context) =>
      bridge.execution.execute(name, input, context),
  },
  {
    origin: () => origin,
    credential: () => process.env.CRYSTAL_MCP_CLIENT_TOKEN,
    allowUnauthenticated: process.env.CRYSTAL_MCP_NO_AUTH === '1',
    onConnectionClosed: bridge.releaseConnection,
  },
);
const http = createServer((request, response) => {
  const path = new URL(request.url ?? '/', origin).pathname;
  const work =
    path === '/mcp'
      ? handle(request, response)
      : path.startsWith('/host/')
        ? bridge.handle(path, request, response)
        : undefined;
  if (path === '/health') {
    response
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ ok: true }));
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
http.listen(port, '127.0.0.1', () =>
  process.stdout.write(`Crystal MCP ready at ${origin}/mcp\n`),
);
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => {
    bridge.close();
    void handle.close().then(() => http.close(() => process.exit(0)));
  });
