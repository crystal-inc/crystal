import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { localClientCredential } from '../src/clientConfiguration.js';
import { ensureLocalRelay } from '../src/ensureLocalRelay.js';
import { closeServer, portOf } from './_http';
import { hostOrigin, NativeFixture } from './_nativeLocalHost';

// The relay this file starts in-process is the build before an app update: it speaks the previous
// relay protocol. The app under test (`dist/mcp.mjs`) speaks the current one.
vi.mock('../src/relayProtocol.js', async (original) => ({
  RELAY_PROTOCOL_VERSION:
    (await original<typeof import('../src/relayProtocol.js')>())
      .RELAY_PROTOCOL_VERSION - 1,
}));

async function freePort() {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = portOf(probe);
  await closeServer(probe);
  return port;
}

test('after an app update the app takes its address back from the stdio relay of the build before, and an agent by address initializes again there', async () => {
  const fixture = new NativeFixture();
  let relay: Awaited<ReturnType<typeof ensureLocalRelay>> | undefined;
  const agents: Client[] = [];
  try {
    await fixture.initialize();
    const port = await freePort();
    const address = `http://127.0.0.1:${port}`;
    const directory = join(fixture.home, 'relay');
    await mkdir(directory, { recursive: true, mode: 0o700 });
    // The previous build's stdio bridge started the relay, with the same settings.
    relay = await ensureLocalRelay(
      {
        apiOrigin: `http://127.0.0.1:${portOf(fixture.backend)}`,
        hostOrigins: [hostOrigin],
        origin: address,
      },
      await localClientCredential(directory),
      async () => {},
      directory,
      'stdio',
    );
    assert.equal(relay.origin, address);
    const byAddress = new Client({ name: 'by-address', version: '1' });
    agents.push(byAddress);
    await byAddress.connect(
      new StreamableHTTPClientTransport(new URL(address + '/mcp')),
    );

    const native = await fixture.start({ defaultPort: port });
    assert.equal(native.origin, address);
    await relay.yielded;
    const editor = await fixture.host(await fixture.proof());
    editor.nodes.set('landing', 'updated app document');
    const read = (client: Client) =>
      client
        .callTool(
          { name: 'read', arguments: { nodeId: 'landing' } },
          undefined,
          { timeout: 8000 },
        )
        .then((result) => CallToolResultSchema.parse(result).structuredContent);
    await assert.rejects(
      read(byAddress),
      (error: unknown) =>
        error instanceof StreamableHTTPError && error.code === 404,
    );
    const again = new Client({ name: 'by-address-again', version: '1' });
    agents.push(again);
    await again.connect(
      new StreamableHTTPClientTransport(new URL(address + '/mcp')),
    );
    assert.deepEqual(await read(again), {
      nodeId: 'landing',
      value: 'updated app document',
    });
  } finally {
    await Promise.allSettled(agents.map((agent) => agent.close()));
    await relay?.close().catch(() => undefined);
    await fixture.close();
  }
}, 30000);
