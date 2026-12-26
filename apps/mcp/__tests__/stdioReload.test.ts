import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  CallToolResultSchema,
  ToolListChangedNotificationSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { NativeFixture, until, type EditorBoundary } from './_nativeLocalHost';
import { portOf } from './_http';

const launcher = new URL('../dist/mcp.mjs', import.meta.url);
const worker = new URL('../dist/mcp-worker.mjs', import.meta.url);

async function install(directory: string, source: string, digest?: string) {
  const file = join(directory, 'mcp-worker.mjs');
  const manifest = join(directory, 'manifest.json');
  await writeFile(file + '.next', source);
  await rename(file + '.next', file);
  await writeFile(
    manifest + '.next',
    JSON.stringify({
      protocolVersion: 1,
      targetPlatform: process.platform,
      targetArch: process.arch,
      assets: {
        'mcp-worker.mjs':
          digest ??
          'sha256:' + createHash('sha256').update(source).digest('hex'),
      },
    }),
  );
  await rename(manifest + '.next', manifest);
}

async function packagedClient(fixture: NativeFixture) {
  const directory = join(fixture.home, 'installed');
  await mkdir(directory);
  const executable = join(directory, 'mcp.mjs');
  await copyFile(launcher, executable);
  const source = await readFile(worker, 'utf8').catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return readFile(launcher, 'utf8');
  });
  await install(directory, source);
  const client = new Client({ name: 'connected across updates', version: '1' });
  let changes = 0;
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
    changes++;
  });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [executable, '--stdio', '--connection', fixture.connectionPath],
    env: fixture.env,
    stderr: 'pipe',
  });
  let updateRejected = false;
  transport.stderr?.on('data', (chunk) => {
    if (String(chunk).includes('kept its current worker'))
      updateRejected = true;
  });
  try {
    await client.connect(transport, { timeout: 10000 });
  } catch (error) {
    await client.close();
    throw error;
  }
  return {
    client,
    source,
    directory,
    changes: () => changes,
    updateRejected: () => updateRejected,
  };
}

async function call(client: Client, name: string, args = {}) {
  const result = CallToolResultSchema.parse(
    await client.callTool(
      { name, arguments: { nodeId: 'sample', ...args } },
      undefined,
      { timeout: 10000 },
    ),
  );
  assert.notEqual(result.isError, true);
  return result;
}

function lastReadSession(editor: EditorBoundary) {
  return editor.commands
    .filter((command) => command.kind === 'call')
    .filter((command) => command.name === 'read')
    .at(-1)?.connectionId;
}

test('a packaged client switches workers after its write, keeps image links, and ignores bad updates', async () => {
  const fixture = new NativeFixture();
  let client: Client | undefined;
  try {
    await fixture.initialize();
    await fixture.start();
    const editor = await fixture.host(await fixture.proof());
    const installed = await packagedClient(fixture);
    client = installed.client;
    const image = await call(client, 'look');
    const link = image.content.find((part) => part.type === 'resource_link');
    assert.ok(link?.type === 'resource_link');
    const originalImage = await client.readResource({ uri: link.uri });
    editor.holdWrites = true;
    const writing = call(client, 'write', { value: 'committed once' });
    void writing.catch(() => {});
    const writes = () =>
      editor.commands.filter(
        (command) => command.kind === 'call' && command.name === 'write',
      );
    await until(() => writes().length === 1, 'old worker dispatched its write');
    const pending = writes()[0]!;
    assert.equal(pending.kind, 'call');

    await install(
      installed.directory,
      installed.source + '\n// next release\n',
    );
    assert.deepEqual((await call(client, 'read')).structuredContent, {
      nodeId: 'sample',
      value: 'committed once',
    });
    assert.equal(lastReadSession(editor), pending.connectionId);
    assert.equal(installed.changes(), 0);
    const result = await fetch(editor.origin + '/host/results', {
      method: 'POST',
      headers: editor.headers,
      body: JSON.stringify({
        callId: pending.callId,
        result: { content: [{ type: 'text', text: 'finished' }] },
      }),
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(result.status, 200);
    await result.body?.cancel();
    await writing;
    await until(
      () => installed.changes() === 1,
      'idle bridge announced the new worker',
    );
    await call(client, 'read');
    assert.equal(lastReadSession(editor), pending.connectionId);
    assert.equal(writes().length, 1);
    assert.deepEqual(
      await client.readResource({ uri: link.uri }),
      originalImage,
    );

    // A digest mismatch must not execute the staged program.
    const marker = join(fixture.home, 'unexpected-worker-execution');
    const unexpected = `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'executed');`;
    await install(installed.directory, unexpected, 'sha256:' + '0'.repeat(64));
    await call(client, 'read');
    await assert.rejects(readFile(marker), { code: 'ENOENT' });
    await install(installed.directory, 'this cannot start {');
    await call(client, 'read');
    assert.equal(lastReadSession(editor), pending.connectionId);
    assert.equal(installed.changes(), 1);
    await install(
      installed.directory,
      installed.source + '\n// a later release\n',
    );
    await call(client, 'read');
    await until(() => installed.changes() === 2, 'later release loaded');
    assert.equal(lastReadSession(editor), pending.connectionId);
  } finally {
    await client?.close();
    await fixture.close();
  }
}, 30000);

test('updating an owning worker keeps the shared relay alive for another client', async () => {
  const fixture = new NativeFixture();
  let client: Client | undefined;
  try {
    await fixture.initialize();
    await mkdir(join(fixture.home, 'relay'));
    const config = {
      origin: 'http://127.0.0.1:0',
      apiOrigin: `http://127.0.0.1:${portOf(fixture.backend)}`,
      hostOrigins: ['tauri://localhost'],
    };
    await writeFile(fixture.connectionPath, JSON.stringify(config));
    const installed = await packagedClient(fixture);
    client = installed.client;
    const owned = JSON.parse(
      await readFile(fixture.connectionPath, 'utf8'),
    ) as typeof config;
    await fixture.start();
    // The desktop can authorize another relay for the same installation.
    fixture.connection = { ...fixture.connection, origin: owned.origin };
    const editor = await fixture.host(await fixture.proof(randomUUID()));
    await writeFile(fixture.connectionPath, JSON.stringify(owned));
    const borrower = await fixture.client(
      'other client sharing the original listener',
    );
    await call(borrower, 'read');
    await call(client, 'read');
    const before = lastReadSession(editor);
    await install(
      installed.directory,
      installed.source + '\n// replacement build\n',
    );
    await call(client, 'read');
    await until(() => installed.changes() === 1, 'owning worker was replaced');
    assert.equal(lastReadSession(editor), before);
    assert.equal((await fetch(owned.origin + '/health')).status, 200);
    await call(borrower, 'read');
    await borrower.close();
    await client.close();
    client = undefined;
    await assert.rejects(fetch(owned.origin + '/health'));
  } finally {
    await client?.close();
    await fixture.close();
  }
}, 30000);

test('an idle client updates after Crystal restarts its relay', async () => {
  const fixture = new NativeFixture();
  let client: Client | undefined;
  try {
    await fixture.initialize();
    const oldRelay = await fixture.start();
    const oldEditor = await fixture.host(await fixture.proof());
    const installed = await packagedClient(fixture);
    client = installed.client;
    await call(client, 'read');
    await oldEditor.close();
    await fixture.stop();
    const newRelay = await fixture.start();
    assert.notEqual(newRelay.origin, oldRelay.origin);
    const newEditor = await fixture.host(await fixture.proof());
    newEditor.nodes.set('sample', 'restarted editor');
    await install(
      installed.directory,
      installed.source + '\n// new app and worker\n',
    );
    await until(
      () => installed.changes() === 1,
      'idle worker updated after app restart',
    );
    assert.deepEqual((await call(client, 'read')).structuredContent, {
      nodeId: 'sample',
      value: 'restarted editor',
    });
  } finally {
    await client?.close();
    await fixture.close();
  }
}, 30000);

test('an update cannot silently move an existing client to a different sign-in session', async () => {
  const fixture = new NativeFixture();
  let client: Client | undefined;
  try {
    await fixture.initialize();
    await fixture.start();
    const oldEditor = await fixture.host(await fixture.proof());
    const installed = await packagedClient(fixture);
    client = installed.client;
    await call(client, 'read');
    const disconnected = await fetch(oldEditor.origin + '/host/disconnect', {
      method: 'POST',
      headers: oldEditor.headers,
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(disconnected.status, 204);
    await oldEditor.close();
    const other = await fixture.host(
      await fixture.proof(randomUUID(), 'other-session'),
    );
    // Suspend just the fixture relay. Its authenticated session still exists.
    const relay = fixture.child;
    assert.ok(relay?.pid);
    assert.ok(relay.kill('SIGSTOP'));
    let suspendedWrite: Promise<void> | undefined;
    try {
      await install(
        installed.directory,
        installed.source + '\n// updated while relay is slow\n',
      );
      await until(
        () => installed.updateRejected() || installed.changes() > 0,
        'slow relay update was considered',
        10000,
      );
      assert.equal(installed.changes(), 0);
      suspendedWrite = assert.rejects(
        call(client, 'write', { value: 'while update is deferred' }),
        /account or host session changed/i,
      );
      void suspendedWrite.catch(() => {});
      // Let the forwarded request's first 1.5 s relay ping expire.
      await delay(2000);
    } finally {
      relay.kill('SIGCONT');
    }
    await suspendedWrite;
    await install(
      installed.directory,
      installed.source + '\n// updated while changing sign-in sessions\n',
    );
    await until(
      () => installed.changes() === 1,
      'worker was replaced on the same session',
    );
    // Clients can automatically relist tools after the update notification.
    await client.listTools();
    for (const value of ['first attempt', 'later attempt']) {
      await assert.rejects(
        call(client, 'write', { value }),
        /account or host session changed/i,
      );
    }
    assert.equal(other.nodes.has('sample'), false);
  } finally {
    await client?.close();
    await fixture.close();
  }
}, 30000);
