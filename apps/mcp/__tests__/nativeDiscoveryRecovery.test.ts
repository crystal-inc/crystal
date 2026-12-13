import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { signLocalHostAuthorization } from '../src/localHostAuthorization.js';
import { closeServer, portOf } from './_http';
import { EditorBoundary, hostOrigin, NativeFixture } from './_nativeLocalHost';

async function splitDiscovery(fixture: NativeFixture) {
  await fixture.initialize();
  const native = await fixture.start();
  const editor = await fixture.host(await fixture.proof());
  editor.nodes.set('landing', 'live native document');
  const initial = await fixture.client('warm-catalog');
  await initial.close();
  const config = JSON.parse(await readFile(fixture.connectionPath, 'utf8'));
  await writeFile(
    fixture.connectionPath,
    JSON.stringify({ ...config, origin: 'http://127.0.0.1:0' }),
  );
  const stranded = await fixture.client('stranded-owner');
  const empty = JSON.parse(await readFile(fixture.connectionPath, 'utf8'));
  assert.notEqual(empty.origin, native.origin);
  return { native, stranded, empty };
}

for (const recovery of ['resolve', 'authorization'] as const) {
  test(`native ${recovery} republishes its live relay so a stranded owner recovers`, async () => {
    const fixture = new NativeFixture();
    try {
      const { native, stranded, empty } = await splitDiscovery(fixture);
      if (recovery === 'resolve') {
        assert.equal(
          ((await fixture.control({ action: 'resolve' })) as { origin: string })
            .origin,
          native.origin,
        );
      } else {
        await fixture.proof();
      }
      assert.equal(
        JSON.parse(await readFile(fixture.connectionPath, 'utf8')).origin,
        native.origin,
      );
      const result = CallToolResultSchema.parse(
        await stranded.callTool(
          { name: 'read', arguments: { nodeId: 'landing' } },
          undefined,
          { timeout: 4000 },
        ),
      );
      assert.deepEqual(result.structuredContent, {
        nodeId: 'landing',
        value: 'live native document',
      });
      assert.equal((await fetch(empty.origin + '/health')).status, 200);
      assert.equal(
        (await stat(join(fixture.home, 'relay/connection.json'))).mode & 0o777,
        0o600,
      );
    } finally {
      await fixture.close();
    }
  }, 15000);
}

for (const recovery of ['resolve', 'authorization'] as const) {
  for (const damaged of [
    'missing',
    'malformed',
    'invalid',
    'invalid-url',
  ] as const) {
    test(`native ${recovery} repairs ${damaged} discovery without ending its live relay`, async () => {
      const fixture = new NativeFixture();
      try {
        await fixture.initialize();
        const native = await fixture.start();
        const editor = await fixture.host(await fixture.proof());
        editor.nodes.set('landing', 'retained document');
        const client = await fixture.client('retained-native-host');
        if (damaged === 'missing') await rm(fixture.connectionPath);
        else if (damaged === 'invalid-url')
          await writeFile(
            fixture.connectionPath,
            JSON.stringify({
              apiOrigin: 'https://api.crystal.design',
              origin: 'invalid-url',
              hostOrigins: ['tauri://localhost'],
            }),
          );
        else
          await writeFile(
            fixture.connectionPath,
            damaged === 'malformed' ? '{' : '{}',
          );
        if (recovery === 'resolve')
          await fixture.control({ action: 'resolve' });
        else await fixture.proof();
        assert.equal(
          JSON.parse(await readFile(fixture.connectionPath, 'utf8')).origin,
          native.origin,
        );
        assert.equal((await fetch(native.origin + '/health')).status, 200);
        const result = CallToolResultSchema.parse(
          await client.callTool(
            { name: 'read', arguments: { nodeId: 'landing' } },
            undefined,
            { timeout: 4000 },
          ),
        );
        assert.deepEqual(result.structuredContent, {
          nodeId: 'landing',
          value: 'retained document',
        });
      } finally {
        await fixture.close();
      }
    }, 15000);
  }
}

test('failed native authorization cannot overwrite relay discovery', async () => {
  const fixture = new NativeFixture();
  try {
    const { empty } = await splitDiscovery(fixture);
    await assert.rejects(
      fixture.control({
        action: 'authorize-local-host',
        binding: {
          relayId: '00000000-0000-0000-0000-000000000000',
          hostId: '00000000-0000-0000-0000-000000000000',
          relayOrigin: empty.origin,
        },
        scope: { userId: 'u', sessionId: 's', libraryId: 'l' },
        expiresAt: Date.now() + 120000,
      }),
    );
    assert.equal(
      JSON.parse(await readFile(fixture.connectionPath, 'utf8')).origin,
      empty.origin,
    );
  } finally {
    await fixture.close();
  }
}, 15000);

/** A port nothing listens on now, outside the installations' reserved addresses. */
async function freePort() {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = portOf(probe);
  await closeServer(probe);
  return port;
}

/**
 * Claude's desktop app started the installation's relay through the stdio bridge while Crystal
 * was closed; then Crystal starts, at the installation's own address. `stale` is what the bridge's
 * discovery said that the app no longer does (nothing, another backend, other editor origins).
 */
for (const stale of ['same settings', 'apiOrigin', 'hostOrigins'] as const) {
  test(`an agent connected by address keeps reaching Crystal when the app starts after a stdio bridge started its relay (${stale})`, async () => {
    const fixture = new NativeFixture();
    const agents: Client[] = [];
    try {
      await fixture.initialize();
      const port = await freePort();
      const address = `http://127.0.0.1:${port}`;
      const backend = `http://127.0.0.1:${portOf(fixture.backend)}`;
      await mkdir(join(fixture.home, 'relay'), {
        recursive: true,
        mode: 0o700,
      });
      await writeFile(
        fixture.connectionPath,
        JSON.stringify({
          apiOrigin: stale === 'apiOrigin' ? 'http://127.0.0.1:1' : backend,
          hostOrigins: [
            stale === 'hostOrigins' ? 'tauri://other-build' : hostOrigin,
          ],
          origin: address,
          applicationPath: join(fixture.home, 'fake-editor'),
        }),
      );
      const stdio = await fixture.client('claude-desktop');
      assert.equal((await fetch(address + '/health')).status, 200);
      // An agent configured by address is connected before Crystal opens.
      const byAddress = new Client({ name: 'by-address', version: '1' });
      agents.push(byAddress);
      await byAddress.connect(
        new StreamableHTTPClientTransport(new URL(address + '/mcp')),
      );

      const native = await fixture.start({ defaultPort: port });
      assert.equal(native.origin, address);
      const discovery = JSON.parse(
        await readFile(fixture.connectionPath, 'utf8'),
      );
      assert.equal(discovery.origin, address);
      assert.equal(discovery.apiOrigin, backend);
      assert.deepEqual(discovery.hostOrigins, [hostOrigin]);
      const editor = await fixture.host(await fixture.proof());
      editor.nodes.set('landing', 'desktop document');
      const read = (client: Client) =>
        client
          .callTool(
            { name: 'read', arguments: { nodeId: 'landing' } },
            undefined,
            { timeout: 8000 },
          )
          .then(
            (result) => CallToolResultSchema.parse(result).structuredContent,
          );
      const expected = { nodeId: 'landing', value: 'desktop document' };

      if (stale === 'same settings') {
        // The app borrows the bridge's relay: the agent's session goes on as it was.
        assert.deepEqual(await read(byAddress), expected);
      } else {
        // The bridge's relay gave the address back: the agent's session was that relay's, so its
        // next request is answered 404, which tells an MCP client to initialize again, and the
        // new session at the same address reaches the editor.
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
        assert.deepEqual(await read(again), expected);
      }
      // The bridge itself goes on through the app's relay.
      assert.deepEqual(await read(stdio), expected);
    } finally {
      await Promise.allSettled(agents.map((agent) => agent.close()));
      await fixture.close();
    }
  }, 30000);
}

test('a stdio relay with another backend keeps its address while an editor is registered there, and refuses a forged request', async () => {
  const fixture = new NativeFixture();
  const editors: EditorBoundary[] = [];
  try {
    await fixture.initialize();
    const port = await freePort();
    const address = `http://127.0.0.1:${port}`;
    await mkdir(join(fixture.home, 'relay'), { recursive: true, mode: 0o700 });
    await writeFile(
      fixture.connectionPath,
      JSON.stringify({
        apiOrigin: 'http://127.0.0.1:1',
        hostOrigins: [hostOrigin],
        origin: address,
      }),
    );
    await fixture.client('stdio-owner-with-editor');
    const forged = await fetch(address + '/relay/yield', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + 'x'.repeat(43) },
    });
    assert.equal(forged.status, 401);
    // An editor of the other backend registered with that relay holds it.
    const credential = await readFile(
      join(fixture.home, 'relay/client-token'),
      'utf8',
    );
    const challenge = await (await fetch(address + '/host/challenge')).json();
    const hostId = randomUUID();
    const registered = await fetch(address + '/host/register', {
      method: 'POST',
      headers: { Origin: hostOrigin, 'content-type': 'application/json' },
      body: JSON.stringify({
        surface: 'app',
        hostId,
        authorization: signLocalHostAuthorization(
          credential,
          { ...challenge, hostId },
          { userId: 'u', sessionId: 's', libraryId: 'l' },
          Date.now() + 120_000,
        ),
      }),
    });
    assert.equal(registered.status, 200, await registered.clone().text());
    const editor = new EditorBoundary(
      address,
      ((await registered.json()) as { hostToken: string }).hostToken,
    );
    editors.push(editor);
    editor.start();

    const native = await fixture.start({ defaultPort: port });
    assert.notEqual(native.origin, address);
    assert.equal((await fetch(address + '/health')).status, 200);
  } finally {
    await Promise.allSettled(editors.map((editor) => editor.close()));
    await fixture.close();
  }
}, 15000);
