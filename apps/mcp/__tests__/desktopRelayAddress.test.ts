import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { localClientCredential } from '../src/clientConfiguration.js';
import { RELAY_PROTOCOL_VERSION } from '../src/relayProtocol.js';
import { closeServer, portOf } from './_http';
import { hostOrigin, NativeFixture, until } from './_nativeLocalHost';

async function freePort() {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = portOf(probe);
  await closeServer(probe);
  return port;
}

/**
 * A stdio worker of a build before `/relay/yield`, as a reloadable bridge stages it
 * (`<tmp>/crystal-mcp-worker-*\/mcp-worker.mjs <connection.json>`): it holds the installation's
 * address, proves the installation key under the previous relay protocol and answers anything
 * else 404, so it can neither be borrowed nor asked to give the address back.
 */
const OLDER_RELAY = `
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
const connectionPath = process.argv.at(-1);
const { port, apiOrigin, hostOrigin, protocolVersion } = JSON.parse(process.env.OLDER_RELAY);
const credential = readFileSync(join(dirname(connectionPath), 'client-token'), 'utf8').trim();
const origin = 'http://127.0.0.1:' + port;
const relayId = '00000000-0000-4000-8000-000000000001';
const server = createServer((request, response) => {
  const url = new URL(request.url, origin);
  if (url.pathname !== '/health') return response.writeHead(404).end();
  const status = { origin, apiOrigin, hostOrigins: [hostOrigin], relayId, protocolVersion: Number(protocolVersion) };
  const proof = createHmac('sha256', credential)
    .update(url.searchParams.get('challenge') + '\\n' + JSON.stringify(status))
    .digest('base64url');
  response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, ...status, proof }));
});
server.listen(Number(port), '127.0.0.1', () => process.stdout.write('listening\\n'));
process.stdin.resume();
`;

/**
 * `worker`: staged by a reloadable bridge, the form every build with fixed addresses runs.
 * `bridge`: the relay inside the bridge process an agent app talks to, which is never ended.
 */
async function startOlderRelay(
  fixture: NativeFixture,
  port: number,
  form: 'worker' | 'bridge',
) {
  const directory = join(
    fixture.home,
    form === 'worker' ? 'crystal-mcp-worker-older' : 'older-app/local-ai',
  );
  await mkdir(directory, { recursive: true });
  const script = join(
    directory,
    form === 'worker' ? 'mcp-worker.mjs' : 'mcp.mjs',
  );
  await writeFile(script, OLDER_RELAY);
  const child = spawn(
    process.execPath,
    form === 'worker'
      ? [script, fixture.connectionPath]
      : [script, '--stdio', '--connection', fixture.connectionPath],
    {
      stdio: ['pipe', 'pipe', 'inherit'],
      env: {
        OLDER_RELAY: JSON.stringify({
          port,
          apiOrigin: `http://127.0.0.1:${portOf(fixture.backend)}`,
          hostOrigin,
          protocolVersion: RELAY_PROTOCOL_VERSION - 1,
        }),
      },
    },
  );
  await once(child.stdout!, 'data');
  return child;
}

const ended = (child: ChildProcess) =>
  child.exitCode !== null || child.signalCode !== null;

/** The running app's relay address, once it has taken `address` back (no restart). */
async function reclaimed(fixture: NativeFixture, address: string) {
  const deadline = Date.now() + 10_000;
  let origin = fixture.connection.origin;
  while (origin !== address && Date.now() < deadline) {
    await delay(100);
    origin = (
      (await fixture.control({ action: 'resolve' })) as { origin: string }
    ).origin;
  }
  fixture.connection = { ...fixture.connection, origin };
  return origin;
}

async function stopChild(child: ChildProcess | undefined) {
  if (!child || ended(child)) return;
  const exited = once(child, 'exit');
  child.kill('SIGKILL');
  await exited;
}

/** An agent configured by the installation's address: what it is told and what it reads. */
async function byAddress(address: string) {
  const agent = new Client({ name: 'by-address', version: '1' });
  await agent.connect(
    new StreamableHTTPClientTransport(new URL(address + '/mcp')),
  );
  try {
    const read = CallToolResultSchema.parse(
      await agent.callTool(
        { name: 'read', arguments: { nodeId: 'landing' } },
        undefined,
        { timeout: 8000 },
      ),
    ).structuredContent;
    return { instructions: agent.getInstructions(), read };
  } finally {
    await agent.close();
  }
}

async function preparedInstallation(fixture: NativeFixture) {
  await fixture.initialize();
  const directory = join(fixture.home, 'relay');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await localClientCredential(directory);
  const port = await freePort();
  return { port, address: `http://127.0.0.1:${port}` };
}

test('the app takes its address over from a stdio worker of a build too old to give it back', async () => {
  const fixture = new NativeFixture();
  let older: ChildProcess | undefined;
  try {
    const { port, address } = await preparedInstallation(fixture);
    older = await startOlderRelay(fixture, port, 'worker');

    // Only Macs have workers this old.
    const native = await fixture.start({ defaultPort: port, mac: true });
    assert.equal(native.origin, address);
    await until(() => ended(older!), 'the older worker ended');
    const editor = await fixture.host(await fixture.proof());
    editor.nodes.set('landing', 'current app document');
    assert.deepEqual(await byAddress(address), {
      instructions: 'Shared catalog at isolated editor boundary',
      read: { nodeId: 'landing', value: 'current app document' },
    });
    assert.equal(
      JSON.parse(await readFile(fixture.connectionPath, 'utf8')).origin,
      address,
    );
  } finally {
    await stopChild(older);
    await fixture.close();
  }
}, 30000);

test('the running app reclaims its address once whatever held it lets it go', async () => {
  const fixture = new NativeFixture();
  let holder: Server | undefined;
  try {
    const { port, address } = await preparedInstallation(fixture);
    // Something that is not this installation's relay holds the address: it is never touched.
    holder = createServer((_request, response) =>
      response.writeHead(404).end(),
    );
    await new Promise<void>((resolve) =>
      holder!.listen(port, '127.0.0.1', resolve),
    );

    const native = await fixture.start({ defaultPort: port });
    assert.notEqual(native.origin, address);
    await closeServer(holder);
    holder = undefined;

    assert.equal(await reclaimed(fixture, address), address);
    assert.equal(
      JSON.parse(await readFile(fixture.connectionPath, 'utf8')).origin,
      address,
    );
    const editor = await fixture.host(await fixture.proof());
    editor.nodes.set('landing', 'reclaimed document');
    assert.deepEqual(await byAddress(address), {
      instructions: 'Shared catalog at isolated editor boundary',
      read: { nodeId: 'landing', value: 'reclaimed document' },
    });
  } finally {
    if (holder) await closeServer(holder);
    await fixture.close();
  }
}, 30000);

test('agents stay at the address while an older relay that cannot be ended holds it, and reach the app once it lets go', async () => {
  const fixture = new NativeFixture();
  let older: ChildProcess | undefined;
  try {
    const { port, address } = await preparedInstallation(fixture);
    const claude = join(fixture.home, 'claude/.claude.json');
    await mkdir(join(fixture.home, 'claude'), { recursive: true });
    await writeFile(
      claude,
      JSON.stringify({
        mcpServers: {
          'crystal-dev-fixture': { type: 'http', url: address + '/mcp' },
        },
      }),
    );
    older = await startOlderRelay(fixture, port, 'bridge');

    const native = await fixture.start({
      defaultPort: port,
      clientName: 'crystal-dev-fixture',
      mac: true,
    });
    assert.notEqual(native.origin, address);
    const editor = await fixture.host(await fixture.proof());
    editor.nodes.set('landing', 'document after the older relay');
    // Stdio clients find the app's relay meanwhile; agents keep the address they were given.
    assert.equal(
      JSON.parse(await readFile(fixture.connectionPath, 'utf8')).origin,
      native.origin,
    );
    await delay(500);
    assert.equal(ended(older), false);
    const entry = async () =>
      JSON.parse(await readFile(claude, 'utf8')).mcpServers[
        'crystal-dev-fixture'
      ].url;
    assert.equal(await entry(), address + '/mcp');

    await stopChild(older);
    assert.equal(await reclaimed(fixture, address), address);
    await fixture.host(await fixture.proof()).then((moved) => {
      moved.nodes.set('landing', 'document after the older relay');
    });
    assert.deepEqual((await byAddress(address)).read, {
      nodeId: 'landing',
      value: 'document after the older relay',
    });
    assert.equal(await entry(), address + '/mcp');
  } finally {
    await stopChild(older);
    await fixture.close();
  }
}, 30000);
