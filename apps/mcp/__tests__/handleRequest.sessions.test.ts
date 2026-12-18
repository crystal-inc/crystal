import { expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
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
  async function connect({ events = true } = {}) {
    const client = new Client({ name: 'session-test', version: '1' });
    const transport = new StreamableHTTPClientTransport(
      new URL(origin + '/mcp'),
      {
        requestInit: { headers: { Authorization: 'Bearer token' } },
        fetch: (input, init) =>
          !events && init?.method === 'GET'
            ? Promise.resolve(new Response(null, { status: 405 }))
            : fetch(input, init),
      },
    );
    clients.push(client);
    await client.connect(transport);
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
  // Advance the reaper only after both clients finish the HTTP handshake and
  // the slow call has reached the runtime, regardless of network scheduling.
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  let started!: () => void;
  const slowStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  let finish!: () => void;
  const slowFinished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  try {
    const f = await fixture(
      {
        describe: async () => live,
        async call(name) {
          if (name === 'slow') {
            started();
            await slowFinished;
          }
          return { content: [{ type: 'text', text: name }] };
        },
      },
      { detachedSessionMs: 150 },
    );
    try {
      // The abandoned client leaves without a DELETE.
      const abandoned = await f.connect({ events: false });
      await abandoned.transport.close();
      // A call is the only thing keeping this client's session attached.
      const busy = await f.connect({ events: false });
      expect(busy.client.getServerVersion()?.icons).toEqual([
        {
          src: 'https://crystal.design/icon.svg',
          mimeType: 'image/svg+xml',
          sizes: ['any'],
        },
      ]);
      const slow = busy.client.callTool({ name: 'slow', arguments: {} });
      await Promise.race([
        slowStarted,
        slow.then(() => {
          throw new Error(
            'The slow call completed before reaching the runtime.',
          );
        }),
      ]);
      await vi.advanceTimersByTimeAsync(450);
      expect(f.closed).toHaveLength(1);
      finish();
      expect(CallToolResultSchema.parse(await slow).content[0]).toMatchObject({
        text: 'slow',
      });
    } finally {
      finish();
      await f.close();
    }
  } finally {
    vi.useRealTimers();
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

it('takes an edit call as large as the host bridge carries, such as files a stdio bridge read', async () => {
  const received: number[] = [];
  const f = await fixture({
    describe: async () => live,
    async call(_name, input) {
      received.push(JSON.stringify(input).length);
      return { content: [{ type: 'text', text: 'ok' }] };
    },
  });
  try {
    const { client } = await f.connect();
    // 12 MiB of base64: over the MCP SDK's default 4 MiB body, under the relay's 16 MiB.
    const data = 'A'.repeat(12 * 1024 * 1024);
    const result = await client.callTool(
      {
        name: 'edit',
        arguments: { ops: [{ op: 'asset', files: [{ data }] }] },
      },
      CallToolResultSchema,
    );
    expect(result.isError).toBeFalsy();
    expect(received[0]).toBeGreaterThan(data.length);
  } finally {
    await f.close();
  }
});
