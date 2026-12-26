import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { assertMovedPast, portOf, closeServer } from './_http';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import {
  copyFile,
  chmod,
  mkdtemp,
  mkdir,
  readFile,
  realpath,
  rm,
  writeFile,
  stat,
} from 'node:fs/promises';
import {
  createServer,
  request,
  type IncomingHttpHeaders,
  type Server,
} from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { randomUUID, createHmac } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { parse as parseToml } from 'smol-toml';
import {
  CallToolResultSchema,
  type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js';
import { isJsonObject } from '@repo/api-contracts/mcp-host/relay';

// Plain objects: smol-toml tables have a null prototype, which strict deep equality checks.
const parse = (text: string) => structuredClone(parseToml(text));

const imageFixture = {
  type: 'image' as const,
  mimeType: 'image/png',
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9a0AAAAASUVORK5CYII=',
};

async function checkImage(client: Client, expectedDirectory: string) {
  const result = CallToolResultSchema.parse(
    await client.callTool({ name: 'read', arguments: { image: true } }),
  );
  assert.deepEqual(result.content[0], imageFixture);
  assert.equal(
    result.content.length,
    3,
    'exactly one local file and resource link accompany the original image',
  );
  const pathText = result.content.find((item) => item.type === 'text');
  assert.ok(pathText?.type === 'text');
  const path = pathText.text.slice('Image file: '.length);
  assert.ok(
    path.startsWith(
      join(await realpath(expectedDirectory), 'image-artifacts') + '/',
    ),
  );
  assert.equal((await readFile(path)).toString('base64'), imageFixture.data);
  const link = result.content.find((item) => item.type === 'resource_link');
  assert.ok(link?.type === 'resource_link');
  const resource = await client.readResource({ uri: link.uri });
  assert.deepEqual(resource.contents, [
    { uri: link.uri, mimeType: imageFixture.mimeType, blob: imageFixture.data },
  ]);
  return link.uri;
}

function textOf(result: CallToolResult): string {
  const first = result.content[0];
  assert.ok(first?.type === 'text');
  return first.text;
}

/**
 * The agent apps' CLIs "installed" in this test's home, and the native input that confines the
 * search to it, so nothing on the real Mac is found.
 */
async function installedClis(home: string, commands: readonly string[]) {
  await mkdir(join(home, 'bin'), { recursive: true });
  for (const command of commands) {
    await writeFile(join(home, 'bin', command), '#!/bin/sh\n');
    await chmod(join(home, 'bin', command), 0o755);
  }
  return {
    applications: [join(home, 'Applications')],
    commands: [join(home, 'bin')],
  };
}

// Exercises the distributed executable and real MCP/host HTTP transports.
// Serial reconnect grace periods need a cumulative budget beyond 60 seconds.
test('packaged native and stdio transports preserve discovery, ownership and reconnects', async () => {
  const home = await mkdtemp(join(tmpdir(), 'crystal-mcp-io-'));
  const hostOrigin = 'tauri://localhost';
  const backend = createServer(async (req, res) => {
    if (req.url !== '/mcp/host-grants/verify') {
      res.writeHead(404, { 'content-type': 'application/json' }).end('{}');
      return;
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    assert.equal(req.url, '/mcp/host-grants/verify');
    const allowed = req.headers.authorization === 'Bearer test-grant';
    res.writeHead(allowed ? 200 : 401, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify(
        allowed
          ? {
              binding: JSON.parse(body),
              userId: 'test-user',
              sessionId: 'test-session',
              sessionGeneration: 1,
              expiresAt: Date.now() + 120_000,
            }
          : {},
      ),
    );
  });
  backend.listen(0, '127.0.0.1');
  await once(backend, 'listening');
  let child: ChildProcessWithoutNullStreams | undefined;
  function currentChild(): ChildProcessWithoutNullStreams {
    assert.ok(child);
    return child;
  }
  let client;
  let transport;
  let poll;
  let stdioClient;
  let secondStdioClient;
  let webAbort: AbortController | undefined;
  let foreignRelay: Server | undefined;
  let restartBlocker: Server | undefined;
  try {
    const executable = join(home, 'mcp.mjs');
    await copyFile(
      fileURLToPath(new URL('../dist/mcp.mjs', import.meta.url)),
      executable,
    );
    await mkdir(join(home, '.codex'));
    await mkdir(join(home, '.cursor'));
    const searchPlaces = await installedClis(home, [
      'claude',
      'codex',
      'cursor',
    ]);
    await writeFile(
      join(home, '.codex/config.toml'),
      '# Keep this comment\nmodel = "test-model"\n[mcp_servers.other]\nurl = "https://example.com/mcp"\n',
    );
    await writeFile(
      join(home, '.claude.json'),
      JSON.stringify({
        projects: { '/example': { trusted: true } },
        mcpServers: { other: { type: 'http', url: 'https://example.com/mcp' } },
      }),
    );
    await writeFile(
      join(home, '.cursor/mcp.json'),
      '{"mcpServers":{"other":{"url":"https://example.com/mcp"}}}',
    );
    const opener = join(home, 'open-editor');
    await writeFile(
      opener,
      `#!${process.execPath}
import { readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
const home = ${JSON.stringify(home)};
const config = JSON.parse(await readFile(home + '/app-data/connection.json', 'utf8'));
await writeFile(home + '/opened-editor', String(process.pid));
const registered = await fetch(config.origin + '/host/register', { method: 'POST',
  headers: { Origin: 'tauri://localhost', 'content-type': 'application/json' },
  body: JSON.stringify({ hostId: randomUUID(), surface: 'app', grant: 'test-grant' }) });
const { hostToken } = await registered.json();
const headers = { Origin: 'tauri://localhost', Authorization: 'Bearer ' + hostToken, 'content-type': 'application/json' };
try {
  while (true) {
    const response = await fetch(config.origin + '/host/poll', { headers });
    if (response.status === 204) continue;
    if (!response.ok) break;
    const command = await response.json();
    if (command.kind !== 'call') continue;
    const result = command.name === '__describe'
      ? { content: [], structuredContent: { instructions: 'shared app instructions', tools: [{ name: 'read', description: 'shared read tool', inputJsonSchema: { type: 'object', properties: {} }, readOnly: true }] } }
      : { content: command.input.image ? [${JSON.stringify(imageFixture)}] : [{ type: 'text', text: 'document data' }], structuredContent: { received: command.input } };
    await fetch(config.origin + '/host/results', { method: 'POST', headers, body: JSON.stringify({ callId: command.callId, result }) });
  }
} catch {}
`,
    );
    await chmod(opener, 0o700);
    // Exercise the packaged macOS launch boundary without opening a real app.
    const openApplicationShim = join(home, 'open-application-shim.mjs');
    await writeFile(
      openApplicationShim,
      `import ${JSON.stringify(new URL('_macPlatform.mjs', import.meta.url).href)};
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { appendFileSync, existsSync } from 'node:fs';
const spawn = childProcess.spawn;
const execFile = childProcess.execFile;
const launchEditor = 'import { spawn } from "node:child_process"; const child = spawn(' +
  JSON.stringify(${JSON.stringify(opener)}) +
  ', [], { stdio: "ignore", detached: true }); child.once("spawn", () => child.unref()); child.once("error", () => { process.exitCode = 1; });';
childProcess.spawn = (command, args, options) => {
  if (command !== '/usr/bin/open') return spawn(command, args, options);
  appendFileSync(${JSON.stringify(join(home, 'application-open-args'))}, JSON.stringify(args) + '\\n');
  // The system opener exits after launching; it does not wait for Crystal to quit.
  return spawn(process.execPath, ['--input-type=module', '-e', launchEditor], options);
};
childProcess.execFile = (command, args, callback) => {
  if (command !== '/usr/bin/osascript') return execFile(command, args, callback);
  if (args.at(-1) !== ${JSON.stringify(opener + '.app')})
    return execFile(process.execPath, ['-e', 'process.exit(1)'], callback);
  const running = existsSync(${JSON.stringify(join(home, 'application-running'))});
  // An existing editor reconnects in the background, without a system open request.
  return execFile(process.execPath, ['--input-type=module', '-e',
    (running ? launchEditor : '') + '; process.stdout.write(' + JSON.stringify(running ? 'running' : 'closed') + ');'
  ], callback);
};
syncBuiltinESMExports();
`,
    );
    async function start(
      statuses = ['configured', 'configured', 'configured'],
      input = {},
    ) {
      const process = spawn(
        globalThis.process.execPath,
        [executable, '--native'],
        {
          env: { HOME: home, PATH: globalThis.process.env.PATH },
          stdio: ['pipe', 'pipe', 'pipe'],
        },
      );
      child = process;
      let stderr = '';
      process.stderr.on('data', (data) => {
        stderr += data;
      });
      const lines = createInterface({ input: process.stdout });
      const ready = Promise.race([
        once(lines, 'line').then(([line]) => JSON.parse(line)),
        once(process, 'exit').then(([code]) => {
          throw new Error(`MCP exited ${code}: ${stderr}`);
        }),
        new Promise((_, reject) => {
          const timer = setTimeout(
            () => reject(new Error('MCP startup timed out')),
            15_000,
          );
          timer.unref();
        }),
      ]);
      process.stdin.write(
        JSON.stringify({
          apiOrigin: `http://127.0.0.1:${portOf(backend)}`,
          hostOrigin,
          dataDirectory: join(home, 'app-data'),
          clientName: 'crystal',
          port: 0,
          applicationPath: opener + '.app',
          webOrigin: 'http://localhost:5173',
          // The clients the user chose to add Crystal to on this device.
          configureClients: ['codex', 'claude-code', 'cursor'],
          searchPlaces,
          ...input,
        }) + '\n',
      );
      const result: { origin: string } = await ready;
      assert.match(result.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
      // A start only repairs; the shell applies the user's choice through the control pipe.
      const chosen = (input as { configureClients?: unknown })
        .configureClients ?? ['codex', 'claude-code', 'cursor'];
      if (chosen !== false) {
        const id = randomUUID();
        const answer = once(lines, 'line');
        process.stdin.write(
          JSON.stringify({ id, action: 'configure-clients', clients: chosen }) +
            '\n',
        );
        const applied: { result: { clients: { status: string }[] } } =
          JSON.parse((await answer)[0]);
        assert.deepEqual(
          applied.result.clients.map((c) => c.status),
          statuses,
        );
      }
      lines.close();
      return result.origin;
    }
    const devOrigin = await start(undefined, {
      clientName: 'crystal-dev-3111',
      dataDirectory: join(home, 'dev-data'),
    });
    const devConfig = parse(
      await readFile(join(home, '.codex/config.toml'), 'utf8'),
    );
    assert.ok(isJsonObject(devConfig.mcp_servers));
    // Agents reach an installation by its address, as any local design tool.
    assert.deepEqual(devConfig.mcp_servers['crystal-dev-3111'], {
      url: devOrigin + '/mcp',
    });
    assert.equal(devConfig.mcp_servers.crystal, undefined);
    const devStopped = once(currentChild(), 'exit');
    currentChild().stdin.end();
    assert.equal((await devStopped)[0], 0);
    const origin = await start();
    const token = (
      await readFile(join(home, 'app-data/client-token'), 'utf8')
    ).trim();
    assert.match(token, /^[\w-]{43}$/);
    assert.equal(
      (await stat(join(home, 'app-data/client-token'))).mode & 0o777,
      0o600,
    );
    const codexText = await readFile(join(home, '.codex/config.toml'), 'utf8');
    assert.ok(codexText.includes('# Keep this comment'));
    const codex = parse(codexText);
    assert.ok(isJsonObject(codex.mcp_servers));
    assert.ok(isJsonObject(codex.mcp_servers.other));
    assert.ok(isJsonObject(codex.mcp_servers.crystal));
    assert.deepEqual(
      codex.mcp_servers['crystal-dev-3111'],
      devConfig.mcp_servers['crystal-dev-3111'],
    );
    assert.equal(codex.model, 'test-model');
    assert.equal(codex.mcp_servers.other.url, 'https://example.com/mcp');
    assert.deepEqual(codex.mcp_servers.crystal, { url: origin + '/mcp' });
    for (const [path, entry] of [
      ['.claude.json', { type: 'http', url: origin + '/mcp' }],
      ['.cursor/mcp.json', { url: origin + '/mcp' }],
    ] as const) {
      const config = JSON.parse(await readFile(join(home, path), 'utf8'));
      assert.deepEqual(config.mcpServers.crystal, entry);
      assert.equal(config.mcpServers.other.url, 'https://example.com/mcp');
    }
    assert.equal((await fetch(origin + '/health')).status, 200);
    // A web page never drives Crystal: browsers name their origin, rebinding names another host.
    assert.equal(
      (
        await fetch(origin + '/mcp', {
          method: 'POST',
          headers: { Origin: 'https://untrusted.example' },
        })
      ).status,
      403,
    );
    assert.equal(
      await new Promise<number | undefined>((resolve, reject) =>
        request(origin + '/mcp', {
          method: 'POST',
          headers: { Host: 'rebound.example:' + new URL(origin).port },
        })
          .once('response', (response) => {
            response.resume();
            resolve(response.statusCode);
          })
          .once('error', reject)
          .end(),
      ),
      421,
    );
    assert.equal(
      (
        await fetch(origin + '/mcp', {
          method: 'POST',
          headers: { Authorization: 'Bearer wrong' },
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await fetch(origin + '/host/challenge', {
          headers: { Origin: 'https://untrusted.example' },
        })
      ).status,
      403,
    );
    const challenge = await (
      await fetch(origin + '/host/challenge', {
        headers: { Origin: hostOrigin },
      })
    ).json();
    assert.equal(challenge.relayOrigin, origin);
    async function register(grant: string) {
      return fetch(origin + '/host/register', {
        method: 'POST',
        headers: { Origin: hostOrigin, 'content-type': 'application/json' },
        body: JSON.stringify({ hostId: randomUUID(), surface: 'app', grant }),
      });
    }
    assert.equal((await register('invalid')).status, 401);
    const registered = await register('test-grant');
    assert.equal(registered.status, 200);
    const { hostToken } = await registered.json();
    const hostHeaders = {
      Origin: hostOrigin,
      Authorization: 'Bearer ' + hostToken,
      'content-type': 'application/json',
    };
    const abort = new AbortController();
    const calls: { name: string }[] = [];
    poll = (async () => {
      while (!abort.signal.aborted) {
        const response = await fetch(origin + '/host/poll', {
          headers: hostHeaders,
          signal: abort.signal,
        });
        if (response.status === 204) continue;
        assert.equal(response.status, 200);
        const command = await response.json();
        if (command.kind !== 'call') continue;
        calls.push(command);
        const result =
          command.name === '__describe'
            ? {
                content: [],
                structuredContent: {
                  instructions: 'shared app instructions',
                  tools: [
                    {
                      name: 'read',
                      description: 'shared read tool',
                      inputJsonSchema: { type: 'object', properties: {} },
                      readOnly: true,
                    },
                  ],
                },
              }
            : {
                content: command.input.image
                  ? [imageFixture]
                  : [{ type: 'text', text: 'document data' }],
                structuredContent: { received: command.input },
              };
        const reply = await fetch(origin + '/host/results', {
          method: 'POST',
          headers: hostHeaders,
          body: JSON.stringify({ callId: command.callId, result }),
          signal: abort.signal,
        });
        assert.equal(reply.status, 200);
      }
    })().catch((error) => {
      if (!abort.signal.aborted) throw error;
    });
    client = new Client({ name: 'crystal-io-check', version: '1' });
    transport = new StreamableHTTPClientTransport(new URL(origin + '/mcp'), {
      requestInit: {
        headers: {
          Authorization:
            'Bearer ' +
            createHmac('sha256', token)
              .update('crystal-mcp-client\n' + challenge.relayId)
              .digest('base64url'),
        },
      },
    });
    await client.connect(transport);
    assert.equal(client.getInstructions(), 'shared app instructions');
    const catalog = await client.listTools();
    assert.deepEqual(
      catalog.tools.map((tool) => tool.name),
      ['read'],
    );
    assert.equal(catalog.tools[0]?.description, 'shared read tool');
    const result = CallToolResultSchema.parse(
      await client.callTool({
        name: 'read',
        arguments: { nodeIds: ['example'] },
      }),
    );
    assert.equal(textOf(result), 'document data');
    assert.deepEqual(result.structuredContent?.received, {
      nodeIds: ['example'],
    });
    assert.ok(calls.some((call) => call.name === 'read'));
    // An agent configured with the address alone connects without credentials.
    const anonymous = new Client({
      name: 'crystal-address-check',
      version: '1',
    });
    const anonymousTransport = new StreamableHTTPClientTransport(
      new URL(origin + '/mcp'),
    );
    await anonymous.connect(anonymousTransport);
    assert.deepEqual(
      (await anonymous.listTools()).tools.map((tool) => tool.name),
      ['read'],
    );
    await anonymousTransport.terminateSession();
    await anonymous.close();
    const nativeImageUri = await checkImage(client, join(home, 'app-data'));
    await transport.terminateSession();
    await client.close();
    client = undefined;
    abort.abort();
    await poll;
    await fetch(origin + '/host/disconnect', {
      method: 'POST',
      headers: hostHeaders,
      body: '{}',
    });
    const exited = once(currentChild(), 'exit');
    currentChild().stdin.end();
    assert.equal((await exited)[0], 0);
    await assert.rejects(fetch(origin + '/health'));
    const stdio = new StdioClientTransport({
      command: process.execPath,
      args: [
        '--import',
        openApplicationShim,
        executable,
        '--stdio',
        '--connection',
        join(home, 'app-data/connection.json'),
      ],
      env: { HOME: home, PATH: process.env.PATH ?? '' },
      stderr: 'pipe',
    });
    let stdioErrors = '';
    stdio.stderr?.on('data', (data) => {
      stdioErrors += data;
    });
    stdioClient = new Client({ name: 'stdio-io-check', version: '1' });
    await stdioClient.connect(stdio, { timeout: 10_000 });
    assert.equal(stdioClient.getInstructions(), 'shared app instructions');
    assert.deepEqual(
      (await stdioClient.listTools()).tools.map((tool) => tool.name),
      ['read'],
    );
    await assert.rejects(readFile(join(home, 'opened-editor')));
    assert.equal((await fetch(origin + '/health')).status, 200);
    assert.equal(
      (
        await fetch(origin + '/host/challenge', {
          headers: { Origin: 'http://localhost:5173' },
        })
      ).status,
      200,
    );
    const viaStdio = CallToolResultSchema.parse(
      await stdioClient.callTool(
        { name: 'read', arguments: { nodeIds: ['stdio-example'] } },
        undefined,
        { timeout: 15_000 },
      ),
    );
    assert.equal(textOf(viaStdio), 'document data', stdioErrors);
    const stdioImageUri = await checkImage(stdioClient, join(home, 'app-data'));
    await assert.rejects(
      stdioClient.readResource({ uri: nativeImageUri }),
      /unavailable/,
    );
    assert.deepEqual(
      (await stdioClient.readResource({ uri: stdioImageUri })).contents,
      [
        {
          uri: stdioImageUri,
          mimeType: imageFixture.mimeType,
          blob: imageFixture.data,
        },
      ],
    );
    assert.deepEqual(viaStdio.structuredContent?.received, {
      nodeIds: ['stdio-example'],
    });
    assert.ok(Number(await readFile(join(home, 'opened-editor'), 'utf8')) > 0);
    assert.deepEqual(
      JSON.parse(
        (await readFile(join(home, 'application-open-args'), 'utf8')).trim(),
      ),
      ['-a', opener + '.app'],
      'a closed Crystal application still opens normally',
    );
    const configuredAgain = await start(
      ['configured', 'configured', 'configured'],
      { port: Number(new URL(origin).port) },
    );
    assert.equal(configuredAgain, origin);
    const reopened = once(currentChild(), 'exit');
    currentChild().stdin.end();
    await reopened;
    assert.equal((await fetch(origin + '/health')).status, 200);
    await stdioClient.close();
    stdioClient = undefined;
    await assert.rejects(fetch(origin + '/health'));
    await rm(join(home, 'app-data/catalog.json'));
    const opensBeforeDiscovery = await readFile(
      join(home, 'application-open-args'),
      'utf8',
    ).catch(() => '');
    const discoveryTransport = new StdioClientTransport({
      command: process.execPath,
      args: [
        '--import',
        openApplicationShim,
        executable,
        '--stdio',
        '--connection',
        join(home, 'app-data/connection.json'),
      ],
      env: { HOME: home, PATH: process.env.PATH ?? '' },
      stderr: 'pipe',
    });
    stdioClient = new Client({
      name: 'closed-editor-discovery-check',
      version: '1',
    });
    await stdioClient.connect(discoveryTransport);
    assert.deepEqual((await stdioClient.listTools()).tools, []);
    assert.equal(
      await readFile(join(home, 'application-open-args'), 'utf8').catch(
        () => '',
      ),
      opensBeforeDiscovery,
      'listing tools with no editor and no catalog must not open Crystal',
    );
    await stdioClient.close();
    stdioClient = undefined;
    await writeFile(join(home, 'application-running'), 'running');
    const runningAppTransport = new StdioClientTransport({
      command: process.execPath,
      args: [
        '--import',
        openApplicationShim,
        executable,
        '--stdio',
        '--connection',
        join(home, 'app-data/connection.json'),
      ],
      env: { HOME: home, PATH: process.env.PATH ?? '' },
      stderr: 'pipe',
    });
    stdioClient = new Client({ name: 'running-app-io-check', version: '1' });
    await stdioClient.connect(runningAppTransport);
    const resumed = CallToolResultSchema.parse(
      await stdioClient.callTool(
        { name: 'read', arguments: { reconnect: true } },
        undefined,
        { timeout: 15_000 },
      ),
    );
    assert.equal(textOf(resumed), 'document data');
    assert.equal(
      (await readFile(join(home, 'application-open-args'), 'utf8'))
        .trim()
        .split('\n').length,
      1,
      'reconnecting to a running Crystal must not reopen or activate its window',
    );
    await stdioClient.close();
    stdioClient = undefined;
    await rm(join(home, 'application-running'));
    await rm(join(home, 'opened-editor'), { force: true });
    const webTransport = new StdioClientTransport({
      command: process.execPath,
      args: [
        '--import',
        openApplicationShim,
        executable,
        '--stdio',
        '--connection',
        join(home, 'app-data/connection.json'),
      ],
      env: { HOME: home, PATH: process.env.PATH ?? '' },
      stderr: 'pipe',
    });
    stdioClient = new Client({ name: 'web-stdio-io-check', version: '1' });
    await stdioClient.connect(webTransport);
    const webRegistration = await fetch(origin + '/host/register', {
      method: 'POST',
      headers: {
        Origin: 'http://localhost:5173',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        hostId: randomUUID(),
        surface: 'app',
        grant: 'test-grant',
      }),
    });
    assert.equal(webRegistration.status, 200);
    const webPrincipal = await webRegistration.json();
    const webHeaders = {
      Origin: 'http://localhost:5173',
      Authorization: 'Bearer ' + webPrincipal.hostToken,
      'content-type': 'application/json',
    };
    webAbort = new AbortController();
    const webSignal = webAbort.signal;
    const webPolling = (async () => {
      while (!webSignal.aborted) {
        const response = await fetch(origin + '/host/poll', {
          headers: webHeaders,
          signal: webSignal,
        });
        if (response.status === 204) continue;
        assert.equal(response.status, 200);
        const command = await response.json();
        if (command.kind !== 'call') continue;
        const result =
          command.name === '__describe'
            ? {
                content: [],
                structuredContent: {
                  instructions: 'fresh web instructions',
                  tools: [
                    {
                      name: 'read',
                      description: 'fresh web read',
                      inputJsonSchema: { type: 'object', properties: {} },
                      readOnly: true,
                    },
                  ],
                },
              }
            : {
                content: [
                  { type: 'text', text: 'web document' },
                  { type: 'image', mimeType: 'image/png', data: 'AA==' },
                ],
                structuredContent: { received: command.input },
              };
        await fetch(origin + '/host/results', {
          method: 'POST',
          headers: webHeaders,
          signal: webSignal,
          body: JSON.stringify({ callId: command.callId, result }),
        });
      }
    })().catch((error) => {
      if (!webSignal.aborted) throw error;
    });
    const secondTransport = new StdioClientTransport({
      command: process.execPath,
      args: [
        '--import',
        openApplicationShim,
        executable,
        '--stdio',
        '--connection',
        join(home, 'app-data/connection.json'),
      ],
      env: { HOME: home, PATH: process.env.PATH ?? '' },
      stderr: 'pipe',
    });
    secondStdioClient = new Client({
      name: 'second-stdio-io-check',
      version: '1',
    });
    await secondStdioClient.connect(secondTransport);
    assert.equal(secondStdioClient.getInstructions(), 'fresh web instructions');
    assert.equal(
      (await secondStdioClient.listTools()).tools[0]?.description,
      'fresh web read',
    );
    const webResult = CallToolResultSchema.parse(
      await stdioClient.callTool({
        name: 'read',
        arguments: { web: true },
      }),
    );
    assert.deepEqual(webResult.structuredContent?.received, { web: true });
    assert.deepEqual(webResult.content[1], {
      type: 'image',
      mimeType: 'image/png',
      data: 'AA==',
    });
    await assert.rejects(readFile(join(home, 'opened-editor')));
    await secondStdioClient.close();
    secondStdioClient = undefined;
    assert.equal((await fetch(origin + '/health')).status, 200);
    webAbort.abort();
    await webPolling;
    await stdioClient.close();
    stdioClient = undefined;
    await assert.rejects(fetch(origin + '/health'));
    const nativeOwned = await start(undefined, { applicationPath: opener });
    const handoverTransport = new StdioClientTransport({
      command: process.execPath,
      args: [
        '--import',
        openApplicationShim,
        executable,
        '--stdio',
        '--connection',
        join(home, 'app-data/connection.json'),
      ],
      env: { HOME: home, PATH: process.env.PATH ?? '' },
      stderr: 'pipe',
    });
    stdioClient = new Client({ name: 'relay-handover-io-check', version: '1' });
    await stdioClient.connect(handoverTransport);
    const beforeHandover = CallToolResultSchema.parse(
      await stdioClient.callTool({
        name: 'read',
        arguments: { beforeHandover: true },
      }),
    );
    assert.deepEqual(beforeHandover.structuredContent?.received, {
      beforeHandover: true,
    });
    const nativeExited = once(currentChild(), 'exit');
    currentChild().stdin.end();
    await nativeExited;
    await assert.rejects(fetch(nativeOwned + '/health'));
    const afterHandover = CallToolResultSchema.parse(
      await stdioClient.callTool({
        name: 'read',
        arguments: { afterHandover: true },
      }),
    );
    assert.deepEqual(afterHandover.structuredContent?.received, {
      afterHandover: true,
    });
    await stdioClient.close();
    stdioClient = undefined;
    await assert.rejects(fetch(nativeOwned + '/health'));
    await start();
    assert.equal(
      (await readFile(join(home, 'app-data/client-token'), 'utf8')).trim(),
      token,
    );
    const restarted = once(currentChild(), 'exit');
    currentChild().kill('SIGTERM');
    assert.equal((await restarted)[0], 0);
    await writeFile(
      join(home, '.codex/config.toml'),
      '[mcp_servers.crystal]\nurl = "https://example.com/mcp"\n',
    );
    await writeFile(join(home, '.claude.json'), 'invalid json');
    // Cursor is uninstalled: its CLI and its settings go.
    await rm(join(home, '.cursor'), { recursive: true });
    await rm(join(home, 'bin/cursor'));
    const conflictConfig = await readFile(
      join(home, '.codex/config.toml'),
      'utf8',
    );
    await start(['conflict', 'failed', 'not-installed']);
    assert.equal(
      await readFile(join(home, '.codex/config.toml'), 'utf8'),
      conflictConfig,
    );
    assert.equal(
      await readFile(join(home, '.claude.json'), 'utf8'),
      'invalid json',
    );
    const conflictExit = once(currentChild(), 'exit');
    currentChild().stdin.end();
    assert.equal((await conflictExit)[0], 0);
    const fallback = await start(['conflict', 'failed', 'not-installed'], {
      port: portOf(backend),
    });
    assertMovedPast(fallback, portOf(backend));
    assert.equal(
      JSON.parse(await readFile(join(home, 'app-data/connection.json'), 'utf8'))
        .origin,
      fallback,
    );
    const fallbackExit = once(currentChild(), 'exit');
    currentChild().stdin.end();
    await fallbackExit;

    // The saved port can be taken by another application while Crystal is closed.
    // Stdio must persist its new address before the editor is launched, and a
    // native startup must find that helper instead of opening another relay.
    const foreignRequests: IncomingHttpHeaders[] = [];
    foreignRelay = createServer((request, response) => {
      foreignRequests.push(request.headers);
      response.end('another application');
    });
    foreignRelay.listen(Number(new URL(fallback).port), '127.0.0.1');
    await once(foreignRelay, 'listening');
    const fallbackTransport = new StdioClientTransport({
      command: process.execPath,
      args: [
        '--import',
        openApplicationShim,
        executable,
        '--stdio',
        '--connection',
        join(home, 'app-data/connection.json'),
      ],
      env: { HOME: home, PATH: process.env.PATH ?? '' },
      stderr: 'pipe',
    });
    stdioClient = new Client({ name: 'fallback-stdio-io-check', version: '1' });
    await stdioClient.connect(fallbackTransport, { timeout: 10_000 });
    const moved = JSON.parse(
      await readFile(join(home, 'app-data/connection.json'), 'utf8'),
    ).origin;
    assertMovedPast(moved, Number(new URL(fallback).port));
    const reusedFallback = await start(
      ['conflict', 'failed', 'not-installed'],
      {
        port: undefined,
      },
    );
    assert.equal(reusedFallback, moved);
    const reusedExit = once(currentChild(), 'exit');
    currentChild().stdin.end();
    await reusedExit;
    assert.equal((await fetch(moved + '/health')).status, 200);
    const movedResult = CallToolResultSchema.parse(
      await stdioClient.callTool(
        { name: 'read', arguments: { fallback: true } },
        undefined,
        { timeout: 15_000 },
      ),
    );
    assert.deepEqual(movedResult.structuredContent?.received, {
      fallback: true,
    });
    assert.ok(foreignRequests.length > 0);
    assert.ok(
      foreignRequests.every((headers) => headers.authorization === undefined),
    );
    const idleTransport = new StdioClientTransport({
      command: process.execPath,
      args: [
        '--import',
        openApplicationShim,
        executable,
        '--stdio',
        '--connection',
        join(home, 'app-data/connection.json'),
      ],
      env: { HOME: home, PATH: process.env.PATH ?? '' },
      stderr: 'pipe',
    });
    secondStdioClient = new Client({
      name: 'restart-stdio-io-check',
      version: '1',
    });
    await secondStdioClient.connect(idleTransport);
    await stdioClient.close();
    stdioClient = undefined;
    await assert.rejects(fetch(moved + '/health'));

    // Keep a chat alive while its relay owner restarts and changes ports. Cover
    // both a foreign listener remaining on the old port and that port becoming
    // free before the next call; neither may receive credentials or a new relay.
    for (const oldPort of ['occupied', 'free']) {
      const beforeRestart = JSON.parse(
        await readFile(join(home, 'app-data/connection.json'), 'utf8'),
      ).origin;
      const staleRequests: IncomingHttpHeaders[] = [];
      restartBlocker = createServer((request, response) => {
        staleRequests.push(request.headers);
        response.end('another application');
      });
      restartBlocker.listen(Number(new URL(beforeRestart).port), '127.0.0.1');
      await once(restartBlocker, 'listening');
      // The installation's own address is the one it moved to; something else now holds it.
      const afterRestart = await start(
        ['conflict', 'failed', 'not-installed'],
        {
          port: undefined,
          defaultPort: Number(new URL(beforeRestart).port),
        },
      );
      assertMovedPast(afterRestart, Number(new URL(beforeRestart).port));
      const closeBlocker = async () => {
        assert.ok(restartBlocker);
        await closeServer(restartBlocker);
        restartBlocker = undefined;
      };
      if (oldPort === 'free') await closeBlocker();
      const resumedResult = CallToolResultSchema.parse(
        await secondStdioClient.callTool(
          { name: 'read', arguments: { restarted: oldPort } },
          undefined,
          { timeout: 15_000 },
        ),
      );
      assert.deepEqual(resumedResult.structuredContent?.received, {
        restarted: oldPort,
      });
      const published = async () =>
        JSON.parse(
          await readFile(join(home, 'app-data/connection.json'), 'utf8'),
        ).origin;
      assert.ok(
        staleRequests.every((headers) => headers.authorization === undefined),
      );
      if (oldPort === 'occupied') {
        assert.equal(await published(), afterRestart);
        await closeBlocker();
      } else {
        // The running app takes its own address back once it is free.
        const deadline = Date.now() + 10_000;
        while ((await published()) !== beforeRestart && Date.now() < deadline)
          await delay(50);
        assert.equal(await published(), beforeRestart);
        await assert.rejects(fetch(afterRestart + '/health'));
      }
      const restartedExit = once(currentChild(), 'exit');
      currentChild().stdin.end();
      await restartedExit;
    }
    await secondStdioClient.close();
    secondStdioClient = undefined;
    const borrowedOwnerTransport = new StdioClientTransport({
      command: process.execPath,
      args: [
        '--import',
        openApplicationShim,
        executable,
        '--stdio',
        '--connection',
        join(home, 'app-data/connection.json'),
      ],
      env: { HOME: home, PATH: process.env.PATH ?? '' },
      stderr: 'pipe',
    });
    stdioClient = new Client({ name: 'borrowed-relay-owner', version: '1' });
    await stdioClient.connect(borrowedOwnerTransport);
    const borrowedOrigin = await start(
      ['conflict', 'failed', 'not-installed'],
      {
        port: undefined,
        // This installation's own address is the one the stdio client serves on.
        defaultPort: Number(
          new URL(
            JSON.parse(
              await readFile(join(home, 'app-data/connection.json'), 'utf8'),
            ).origin,
          ).port,
        ),
      },
    );
    await stdioClient.close();
    stdioClient = undefined;
    restartBlocker = createServer((_request, response) =>
      response.end('foreign app'),
    );
    restartBlocker.listen(Number(new URL(borrowedOrigin).port), '127.0.0.1');
    await once(restartBlocker, 'listening');
    // An agent app was pointed at the borrowed relay; it has to follow the move.
    await writeFile(
      join(home, '.codex/config.toml'),
      `[mcp_servers.crystal]\nurl = "${borrowedOrigin}/mcp"\n`,
    );
    // This is the same resolve message the still-running desktop helper receives
    // when its editor loses a borrowed relay. No desktop/helper restart occurs.
    const updates = createInterface({ input: currentChild().stdout });
    const resolved = Promise.race([
      once(updates, 'line').then(([line]) => JSON.parse(line)),
      new Promise((_, reject) => {
        const timeout = setTimeout(
          () => reject(new Error('Native relay rediscovery timed out')),
          15_000,
        );
        timeout.unref();
      }),
    ]);
    currentChild().stdin.write(JSON.stringify({ action: 'resolve' }) + '\n');
    const refreshed = await resolved;
    updates.close();
    assertMovedPast(refreshed.origin, Number(new URL(borrowedOrigin).port));
    assert.equal(
      JSON.parse(await readFile(join(home, 'app-data/connection.json'), 'utf8'))
        .origin,
      refreshed.origin,
    );
    assert.equal(
      await readFile(join(home, '.codex/config.toml'), 'utf8'),
      `[mcp_servers.crystal]\nurl = "${refreshed.origin}/mcp"\n`,
    );
    const freshClientTransport = new StdioClientTransport({
      command: process.execPath,
      args: [
        '--import',
        openApplicationShim,
        executable,
        '--stdio',
        '--connection',
        join(home, 'app-data/connection.json'),
      ],
      env: { HOME: home, PATH: process.env.PATH ?? '' },
      stderr: 'pipe',
    });
    stdioClient = new Client({
      name: 'native-rediscovery-check',
      version: '1',
    });
    await stdioClient.connect(freshClientTransport);
    const rediscovered = CallToolResultSchema.parse(
      await stdioClient.callTool(
        { name: 'read', arguments: { nativeRediscovery: true } },
        undefined,
        { timeout: 15_000 },
      ),
    );
    assert.deepEqual(rediscovered.structuredContent?.received, {
      nativeRediscovery: true,
    });
    await stdioClient.close();
    stdioClient = undefined;
    const rediscoveredExit = once(currentChild(), 'exit');
    currentChild().stdin.end();
    await rediscoveredExit;
    await closeServer(restartBlocker);
    restartBlocker = undefined;
    await assert.rejects(fetch(refreshed.origin + '/health'));
    await assert.rejects(
      start([], { apiOrigin: 'http://untrusted.example' }),
      /MCP exited 1/,
    );
    await writeFile(join(home, 'app-data/client-token'), 'invalid token');
    await assert.rejects(start(), /MCP exited 1/);
  } finally {
    webAbort?.abort();
    await secondStdioClient?.close();
    await stdioClient?.close();
    try {
      process.kill(Number(await readFile(join(home, 'opened-editor'), 'utf8')));
    } catch {}
    await client?.close();
    child?.kill('SIGKILL');
    if (restartBlocker) {
      await closeServer(restartBlocker);
    }
    if (foreignRelay) {
      await closeServer(foreignRelay);
    }
    await closeServer(backend);
    await rm(home, { recursive: true, force: true });
  }
}, 120_000);

test('native control pipe mints scoped proofs only for an authenticated installation relay', async () => {
  const home = await mkdtemp(join(tmpdir(), 'crystal-mcp-local-proof-'));
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('../dist/mcp.mjs', import.meta.url)), '--native'],
    { env: { HOME: home }, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  const lines = createInterface({ input: child.stdout });
  const replies: unknown[] = [];
  lines.on('line', (line) => replies.push(JSON.parse(line)));
  async function next(): Promise<any> {
    const deadline = Date.now() + 10_000;
    while (!replies.length) {
      if (child.exitCode !== null) throw new Error('native helper exited');
      if (Date.now() > deadline)
        throw new Error('native control reply timeout');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return replies.shift();
  }
  try {
    child.stdin.write(
      JSON.stringify({
        apiOrigin: 'https://api.example.test',
        hostOrigin: 'tauri://localhost',
        dataDirectory: join(home, 'data'),
        clientName: 'crystal-test',
        configureClients: false,
        port: 0,
      }) + '\n',
    );
    const connection = await next();
    assert.deepEqual(connection.clients, []);
    const challenge = await (
      await fetch(connection.origin + '/host/challenge')
    ).json();
    const binding = { ...challenge, hostId: randomUUID() };
    const scope = {
      userId: 'user',
      sessionId: 'session',
      libraryId: 'library',
    };
    const id = randomUUID();
    child.stdin.write(
      JSON.stringify({
        id,
        action: 'authorize-local-host',
        binding,
        scope,
        expiresAt: Date.now() + 60_000,
      }) + '\n',
    );
    const reply = await next();
    assert.equal(reply.id, id);
    assert.equal(reply.result.kind, 'local');
    assert.deepEqual(reply.result.claims.scope, scope);
    const registered = await fetch(connection.origin + '/host/register', {
      method: 'POST',
      headers: {
        Origin: 'tauri://localhost',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        hostId: binding.hostId,
        surface: 'app',
        authorization: reply.result,
      }),
    });
    assert.equal(registered.status, 200);
    const credential = (
      await readFile(join(home, 'data/client-token'), 'utf8')
    ).trim();
    assert.ok(!JSON.stringify(reply).includes(credential));
    assert.ok(
      !(await readFile(join(home, 'data/connection.json'), 'utf8')).includes(
        reply.result.proof,
      ),
    );
    for (const invalid of [
      { ...binding, relayId: randomUUID() },
      { ...binding, relayOrigin: 'http://127.0.0.1:1' },
    ]) {
      const badId = randomUUID();
      child.stdin.write(
        JSON.stringify({
          id: badId,
          action: 'authorize-local-host',
          binding: invalid,
          scope,
          expiresAt: Date.now() + 60_000,
        }) + '\n',
      );
      assert.deepEqual(await next(), {
        id: badId,
        error: 'MCP_LOCAL_AUTHORIZATION_FAILED',
      });
    }
    const resolveId = randomUUID();
    child.stdin.write(
      JSON.stringify({ id: resolveId, action: 'resolve' }) + '\n',
    );
    assert.deepEqual(await next(), { id: resolveId, result: connection });
  } finally {
    lines.close();
    child.kill('SIGKILL');
    await rm(home, { recursive: true, force: true });
  }
}, 20_000);

test('a native start adds Crystal to no client until the user chooses, then only to the chosen', async () => {
  const home = await mkdtemp(join(tmpdir(), 'crystal-mcp-client-setup-'));
  await mkdir(join(home, '.codex'));
  await mkdir(join(home, '.cursor'));
  await writeFile(join(home, '.claude.json'), '{}');
  const searchPlaces = await installedClis(home, ['claude', 'codex', 'cursor']);
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('../dist/mcp.mjs', import.meta.url)), '--native'],
    { env: { HOME: home }, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  const lines = createInterface({ input: child.stdout });
  const replies: unknown[] = [];
  lines.on('line', (line) => replies.push(JSON.parse(line)));
  async function next(): Promise<any> {
    const deadline = Date.now() + 10_000;
    while (!replies.length) {
      if (child.exitCode !== null) throw new Error('native helper exited');
      if (Date.now() > deadline)
        throw new Error('native control reply timeout');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return replies.shift();
  }
  const claudeServers = async () =>
    JSON.parse(await readFile(join(home, '.claude.json'), 'utf8')).mcpServers;
  try {
    child.stdin.write(
      JSON.stringify({
        apiOrigin: 'https://api.example.test',
        hostOrigin: 'tauri://localhost',
        dataDirectory: join(home, 'data'),
        clientName: 'crystal',
        port: 0,
        searchPlaces,
      }) + '\n',
    );
    assert.deepEqual((await next()).clients, []);
    assert.equal(await claudeServers(), undefined);
    const inspectId = randomUUID();
    child.stdin.write(
      JSON.stringify({ id: inspectId, action: 'inspect-clients' }) + '\n',
    );
    const inspection = await next();
    assert.equal(inspection.id, inspectId);
    assert.equal(inspection.result.entry.name, 'crystal');
    assert.deepEqual(Object.keys(inspection.result).sort(), [
      'clients',
      'entry',
    ]);
    assert.match(
      inspection.result.entry.url,
      /^http:\/\/127\.0\.0\.1:\d+\/mcp$/,
    );
    assert.deepEqual(
      inspection.result.clients
        .filter((client: { installed: boolean }) => client.installed)
        .map((client: { client: string; status: string }) => [
          client.client,
          client.status,
        ]),
      [
        ['claude-code', 'absent'],
        ['codex', 'absent'],
        ['cursor', 'absent'],
      ],
    );
    const external = new Client({
      name: 'custom-client',
      title: 'Custom App',
      version: '1.0',
      description: 'A third-party client',
      icons: [{ src: 'https://example.test/unused.png' }],
    });
    const agentAddress = new URL(inspection.result.entry.url);
    await external.connect(new StreamableHTTPClientTransport(agentAddress));
    try {
      const observedId = randomUUID();
      child.stdin.write(
        JSON.stringify({ id: observedId, action: 'list-observed-clients' }) +
          '\n',
      );
      assert.deepEqual(await next(), {
        id: observedId,
        result: {
          observedClients: [
            {
              name: 'custom-client',
              title: 'Custom App',
              description: 'A third-party client',
            },
          ],
        },
      });
      assert.equal(
        (await fetch(agentAddress.origin + '/observed-clients')).status,
        403,
      );
    } finally {
      await external.close();
    }
    const configureId = randomUUID();
    child.stdin.write(
      JSON.stringify({
        id: configureId,
        action: 'configure-clients',
        clients: ['cursor'],
      }) + '\n',
    );
    assert.deepEqual(await next(), {
      id: configureId,
      result: { clients: [{ client: 'cursor', status: 'configured' }] },
    });
    const cursor = JSON.parse(
      await readFile(join(home, '.cursor/mcp.json'), 'utf8'),
    );
    assert.deepEqual(cursor.mcpServers.crystal, {
      url: inspection.result.entry.url,
    });
    assert.equal(await claudeServers(), undefined);
    const observe = async (name: string) => {
      const client = new Client({ name, version: '1' });
      await client.connect(new StreamableHTTPClientTransport(agentAddress));
      await client.close();
    };
    const observedNames = async () => {
      const id = randomUUID();
      child.stdin.write(
        JSON.stringify({ id, action: 'list-observed-clients' }) + '\n',
      );
      const reply = await next();
      assert.equal(reply.id, id);
      return reply.result.observedClients.map(
        (entry: { name: string }) => entry.name,
      );
    };
    await observe('grok-build');
    await observe('cursor-vscode');
    await observe('grok-shell-crystal');
    assert.deepEqual(await observedNames(), [
      'custom-client',
      'grok-build',
      'cursor-vscode',
      'grok-shell-crystal',
    ]);
    assert.equal(
      (
        await fetch(agentAddress.origin + '/observed-clients?client=cursor', {
          method: 'DELETE',
        })
      ).status,
      403,
    );
    const disconnectId = randomUUID();
    child.stdin.write(
      JSON.stringify({
        id: disconnectId,
        action: 'disconnect-client',
        client: 'cursor',
      }) + '\n',
    );
    assert.deepEqual(await next(), {
      id: disconnectId,
      result: { clients: [{ client: 'cursor', status: 'disconnected' }] },
    });
    assert.deepEqual(
      JSON.parse(await readFile(join(home, '.cursor/mcp.json'), 'utf8'))
        .mcpServers,
      {},
    );
    assert.deepEqual(await observedNames(), [
      'custom-client',
      'grok-shell-crystal',
    ]);
    await observe('grok-build');
    assert.deepEqual(await observedNames(), [
      'custom-client',
      'grok-shell-crystal',
      'grok-build',
    ]);
    // A client a newer build added is left to that build; a malformed request fails.
    const unknownId = randomUUID();
    child.stdin.write(
      JSON.stringify({
        id: unknownId,
        action: 'configure-clients',
        clients: ['some-new-agent'],
      }) + '\n',
    );
    assert.deepEqual(await next(), { id: unknownId, result: { clients: [] } });
    const invalidId = randomUUID();
    child.stdin.write(
      JSON.stringify({
        id: invalidId,
        action: 'configure-clients',
        clients: 'codex',
      }) + '\n',
    );
    assert.deepEqual(await next(), {
      id: invalidId,
      error: 'MCP_CLIENT_SETUP_FAILED',
    });
  } finally {
    lines.close();
    child.kill('SIGKILL');
    await rm(home, { recursive: true, force: true });
  }
}, 60_000);

test('an agent connecting by address starts while no editor is connected', async () => {
  const home = await mkdtemp(join(tmpdir(), 'crystal-mcp-no-editor-'));
  const data = join(home, 'data');
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('../dist/mcp.mjs', import.meta.url)), '--native'],
    { env: { HOME: home }, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  const lines = createInterface({ input: child.stdout });
  const started = new Promise<{ origin: string }>((resolve) =>
    lines.once('line', (line) => resolve(JSON.parse(line))),
  );
  const connect = async (origin: string) => {
    const client = new Client({
      name: 'crystal-no-editor-check',
      version: '1',
    });
    const transport = new StreamableHTTPClientTransport(
      new URL(origin + '/mcp'),
    );
    await client.connect(transport);
    return { client, transport };
  };
  try {
    child.stdin.write(
      JSON.stringify({
        apiOrigin: 'https://api.example.test',
        hostOrigin: 'tauri://localhost',
        dataDirectory: data,
        clientName: 'crystal-test',
        configureClients: false,
        port: 0,
      }) + '\n',
    );
    const { origin } = await started;
    // Never described: it starts and says Crystal has to be open.
    const first = await connect(origin);
    assert.match(first.client.getInstructions() ?? '', /Crystal is not open/);
    assert.deepEqual((await first.client.listTools()).tools, []);
    await first.transport.terminateSession();
    await first.client.close();
    // Described before: the tools the last editor described.
    await writeFile(
      join(data, 'catalog.json'),
      JSON.stringify({
        tools: [{ name: 'read', inputSchema: { type: 'object' } }],
        instructions: 'Crystal tools',
      }),
    );
    const second = await connect(origin);
    assert.equal(second.client.getInstructions(), 'Crystal tools');
    assert.deepEqual(
      (await second.client.listTools()).tools.map((tool) => tool.name),
      ['read'],
    );
    // A call still needs the editor, and says so.
    await assert.rejects(
      second.client.callTool({ name: 'read', arguments: {} }),
      /No signed-in Crystal is connected/,
    );
    await second.transport.terminateSession();
    await second.client.close();
  } finally {
    child.stdin.end();
    lines.close();
    child.kill('SIGKILL');
    await rm(home, { recursive: true, force: true });
  }
}, 60_000);

test('a native relay brings agent apps back when another process moved them away', async () => {
  const home = await mkdtemp(join(tmpdir(), 'crystal-mcp-displaced-'));
  await mkdir(join(home, '.codex'));
  const searchPlaces = await installedClis(home, ['codex']);
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('../dist/mcp.mjs', import.meta.url)), '--native'],
    { env: { HOME: home }, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  const lines = createInterface({ input: child.stdout });
  const replies: unknown[] = [];
  lines.on('line', (line) => replies.push(JSON.parse(line)));
  async function next(): Promise<any> {
    const deadline = Date.now() + 10_000;
    while (!replies.length) {
      if (child.exitCode !== null) throw new Error('native helper exited');
      if (Date.now() > deadline)
        throw new Error('native control reply timeout');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return replies.shift();
  }
  const codex = join(home, '.codex/config.toml');
  const connection = join(home, 'data/connection.json');
  try {
    child.stdin.write(
      JSON.stringify({
        apiOrigin: 'https://api.example.test',
        hostOrigin: 'tauri://localhost',
        dataDirectory: join(home, 'data'),
        clientName: 'crystal',
        port: 0,
        searchPlaces,
      }) + '\n',
    );
    const { origin } = await next();
    // An older stdio bridge took this relay for foreign, started its own and moved
    // discovery and the agent apps there.
    const elsewhere = 'http://127.0.0.1:1';
    const saved = JSON.parse(await readFile(connection, 'utf8'));
    await writeFile(
      connection,
      JSON.stringify({ ...saved, origin: elsewhere }),
    );
    await writeFile(codex, `[mcp_servers.crystal]\nurl = "${elsewhere}/mcp"\n`);
    const resolveId = randomUUID();
    child.stdin.write(
      JSON.stringify({ id: resolveId, action: 'resolve' }) + '\n',
    );
    assert.equal((await next()).result.origin, origin);
    assert.equal(JSON.parse(await readFile(connection, 'utf8')).origin, origin);
    // The apps follow right after the answer.
    const deadline = Date.now() + 5_000;
    const expected = `[mcp_servers.crystal]\nurl = "${origin}/mcp"\n`;
    while (
      (await readFile(codex, 'utf8')) !== expected &&
      Date.now() < deadline
    )
      await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(await readFile(codex, 'utf8'), expected);
  } finally {
    lines.close();
    child.kill('SIGKILL');
    await rm(home, { recursive: true, force: true });
  }
}, 30_000);
