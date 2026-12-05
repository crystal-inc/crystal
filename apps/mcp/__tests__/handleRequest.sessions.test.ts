import { expect, it } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  CallToolResultSchema,
  McpError,
  ToolListChangedNotificationSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { createMcpRequestHandler } from '../src/handleRequest';
import type { DesignMcpRuntime } from '../src/registerServer';
import { closeServer, portOf } from './_http';

const live = {
  instructions: 'live editor instructions',
  tools: [
    {
      name: 'read',
      description: 'read',
      inputSchema: { type: 'object' as const },
    },
  ],
};

async function fixture(
  runtime: DesignMcpRuntime,
  options: { detachedSessionMs?: number; maxSessions?: number } = {},
) {
  let origin = '';
  const closed: string[] = [];
  const handle = createMcpRequestHandler(runtime, {
    origin: () => origin,
    credential: () => 'token',
    onConnectionClosed: (id) => closed.push(id),
    ...options,
  });
  const http = createServer((req, res) => void handle(req, res));
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  origin = `http://127.0.0.1:${portOf(http)}`;
  const clients: Client[] = [];
  async function connect() {
    const client = new Client({ name: 'session-test', version: '1' });
    const transport = new StreamableHTTPClientTransport(
      new URL(origin + '/mcp'),
      { requestInit: { headers: { Authorization: 'Bearer token' } } },
    );
    await client.connect(transport);
    clients.push(client);
    return { client, transport };
  }
  return {
    handle,
    connect,
    closed,
    async close() {
      await Promise.allSettled(clients.map((client) => client.close()));
      await handle.close();
      await closeServer(http);
    },
  };
}

it('reaps an abandoned session but never one with a call in flight', async () => {
  let finish!: () => void;
  const f = await fixture(
    {
      describe: async () => live,
      async call(name) {
        if (name === 'slow')
          await new Promise<void>((resolve) => {
            finish = resolve;
          });
        return { content: [{ type: 'text', text: name }] };
      },
    },
    { detachedSessionMs: 150 },
  );
  try {
    // A killed client: its connection drops without DELETE.
    const abandoned = await f.connect();
    await abandoned.transport.close();
    // A live client in a long call, with no event stream of its own.
    const busy = await f.connect();
    const slow = busy.client.callTool({ name: 'slow', arguments: {} });
    await expect.poll(() => f.closed.length, { timeout: 3000 }).toBe(1);
    await delay(400);
    expect(f.closed.length).toBe(1);
    finish();
    expect(CallToolResultSchema.parse(await slow).content[0]).toMatchObject({
      text: 'slow',
    });
  } finally {
    await f.close();
  }
});

it('gives the slot of an abandoned session to a new client at capacity', async () => {
  const f = await fixture(
    {
      describe: async () => live,
      call: async () => ({ content: [] }),
    },
    { maxSessions: 2 },
  );
  try {
    const first = await f.connect();
    await f.connect();
    await first.transport.close();
    await delay(50);
    // The third client would have been refused while the first one leaked.
    const third = await f.connect();
    expect((await third.client.listTools()).tools).toHaveLength(1);
    expect(f.closed.length).toBe(1);
  } finally {
    await f.close();
  }
});
