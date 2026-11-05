import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { join } from 'node:path';
import { test } from 'vitest';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { portOf, closeServer } from './_http';
import { NativeFixture, type EditorBoundary, until } from './_nativeLocalHost';

async function ownedChat(fixture: NativeFixture) {
  await fixture.initialize();
  const directory = join(fixture.home, 'relay');
  await mkdir(directory);
  await writeFile(
    fixture.connectionPath,
    JSON.stringify({
      origin: 'http://127.0.0.1:0',
      apiOrigin: `http://127.0.0.1:${portOf(fixture.backend)}`,
      hostOrigins: ['tauri://localhost'],
      applicationPath: join(fixture.home, 'fake-editor'),
    }),
  );
  await writeFile(
    join(directory, 'catalog.json'),
    JSON.stringify({
      instructions: 'Cached editor catalog',
      tools: ['read', 'write'].map((name) => ({
        name,
        description: name,
        inputSchema: { type: 'object' },
      })),
    }),
  );
  const client = await fixture.client('owned-relay-migration');
  const config = JSON.parse(await readFile(fixture.connectionPath, 'utf8'));
  return { client, config };
}

async function editorOn(fixture: NativeFixture, origin: string) {
  const current = fixture.connection;
  fixture.connection = { ...current, origin };
  try {
    return await fixture.host(await fixture.proof());
  } finally {
    fixture.connection = current;
  }
}

async function finishHeldWrite(editor: EditorBoundary) {
  const command = editor.commands.find(
    (c) => c.kind === 'call' && c.name === 'write',
  );
  assert.ok(command?.kind === 'call');
  const response = await fetch(editor.origin + '/host/results', {
    method: 'POST',
    headers: editor.headers,
    body: JSON.stringify({
      callId: command.callId,
      result: { content: [{ type: 'text', text: 'write completed' }] },
    }),
  });
  assert.equal(response.status, 200);
}

const read = (client: Awaited<ReturnType<NativeFixture['client']>>) =>
  client.callTool(
    { name: 'read', arguments: { nodeId: 'landing' } },
    undefined,
    { timeout: 4000 },
  );

test('an idle stdio owner follows authenticated native discovery without restarting its client', async () => {
  const fixture = new NativeFixture();
  try {
    const { client, config } = await ownedChat(fixture);
    const replacement = await fixture.start();
    assert.notEqual(replacement.origin, config.origin);
    const editor = await fixture.host(await fixture.proof());
    editor.nodes.set('landing', 'current design');
    const result = CallToolResultSchema.parse(await read(client));
    assert.deepEqual(result.structuredContent, {
      nodeId: 'landing',
      value: 'current design',
    });
    assert.equal(
      JSON.parse(await readFile(fixture.connectionPath, 'utf8')).origin,
      replacement.origin,
    );
    // Migration does not end the old owner's lifetime: borrowers may exist.
    assert.equal((await fetch(config.origin + '/health')).status, 200);
    await client.close();
    await assert.rejects(fetch(config.origin + '/health'));
    assert.equal((await fetch(replacement.origin + '/health')).status, 200);
  } finally {
    await fixture.close();
  }
}, 15_000);

for (const candidate of ['dead', 'foreign', 'slow'] as const) {
  test(`an owned relay ignores a ${candidate} published candidate without replacing discovery`, async () => {
    const fixture = new NativeFixture();
    let listener: Server | undefined;
    const authorizations: unknown[] = [];
    try {
      const { client, config } = await ownedChat(fixture);
      const replacement = await fixture.start();
      const editor = await editorOn(fixture, config.origin);
      editor.nodes.set('landing', 'existing design');
      await fixture.stop();
      if (candidate !== 'dead') {
        listener = createServer((request, response) => {
          authorizations.push(request.headers.authorization);
          if (candidate === 'foreign') response.end('{}');
        });
        listener.listen(Number(new URL(replacement.origin).port), '127.0.0.1');
        await once(listener, 'listening');
      }
      const result = CallToolResultSchema.parse(await read(client));
      assert.deepEqual(result.structuredContent, {
        nodeId: 'landing',
        value: 'existing design',
      });
      assert.equal(
        JSON.parse(await readFile(fixture.connectionPath, 'utf8')).origin,
        replacement.origin,
      );
      assert.equal((await fetch(config.origin + '/health')).status, 200);
      assert.ok(authorizations.every((value) => value === undefined));
    } finally {
      if (listener) await closeServer(listener);
      await fixture.close();
    }
  }, 15_000);
}

test('migration keeps another client’s dispatched write alive on the old owned relay', async () => {
  const fixture = new NativeFixture();
  try {
    const { client, config } = await ownedChat(fixture);
    const replacement = await fixture.start();
    const published = await readFile(fixture.connectionPath, 'utf8');
    const currentEditor = await fixture.host(await fixture.proof());
    currentEditor.nodes.set('landing', 'new design');
    const oldEditor = await editorOn(fixture, config.origin);
    await writeFile(fixture.connectionPath, JSON.stringify(config));
    const borrower = await fixture.client('borrower-with-active-write');
    oldEditor.holdWrites = true;
    const write = borrower.callTool(
      { name: 'write', arguments: { nodeId: 'landing', value: 'in flight' } },
      undefined,
      { timeout: 5000 },
    );
    // Attach rejection handling immediately so the original bug is reported by
    // assertions, rather than as an unhandled rejection during migration.
    const completion = write.then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
    await until(
      () =>
        oldEditor.commands.some((c) => c.kind === 'call' && c.name === 'write'),
      'borrower write dispatched',
    );
    await writeFile(fixture.connectionPath, published);
    assert.deepEqual(
      CallToolResultSchema.parse(await read(client)).structuredContent,
      { nodeId: 'landing', value: 'new design' },
    );
    assert.equal((await fetch(config.origin + '/health')).status, 200);
    await finishHeldWrite(oldEditor);
    const completed = await completion;
    assert.ok(
      'value' in completed,
      String('error' in completed && completed.error),
    );
    assert.equal(
      oldEditor.commands.filter((c) => c.kind === 'call' && c.name === 'write')
        .length,
      1,
    );
    await borrower.close();
    await client.close();
    await assert.rejects(fetch(config.origin + '/health'));
    assert.equal((await fetch(replacement.origin + '/health')).status, 200);
  } finally {
    await fixture.close();
  }
}, 15_000);

test('returning to a retained owned relay protects its active upstream from later publication', async () => {
  const fixture = new NativeFixture();
  try {
    const { client, config } = await ownedChat(fixture);
    await fixture.start();
    const published = await readFile(fixture.connectionPath, 'utf8');
    const newEditor = await fixture.host(await fixture.proof());
    newEditor.nodes.set('landing', 'new design');
    const oldEditor = await editorOn(fixture, config.origin);
    oldEditor.nodes.set('landing', 'original design');
    assert.deepEqual(
      CallToolResultSchema.parse(await read(client)).structuredContent,
      { nodeId: 'landing', value: 'new design' },
    );
    await writeFile(fixture.connectionPath, JSON.stringify(config));
    assert.deepEqual(
      CallToolResultSchema.parse(await read(client)).structuredContent,
      { nodeId: 'landing', value: 'original design' },
    );
    oldEditor.holdWrites = true;
    const completion = client
      .callTool(
        { name: 'write', arguments: { nodeId: 'landing', value: 'in flight' } },
        undefined,
        { timeout: 5000 },
      )
      .then(
        (value) => ({ value }),
        (error) => ({ error }),
      );
    await until(
      () =>
        oldEditor.commands.some((c) => c.kind === 'call' && c.name === 'write'),
      'owner write dispatched',
    );
    await writeFile(fixture.connectionPath, published);
    // Stay on the working original upstream while that write is in flight.
    assert.deepEqual(
      CallToolResultSchema.parse(await read(client)).structuredContent,
      { nodeId: 'landing', value: 'in flight' },
    );
    await finishHeldWrite(oldEditor);
    const completed = await completion;
    assert.ok(
      'value' in completed,
      String('error' in completed && completed.error),
    );
    assert.equal(
      oldEditor.commands.filter((c) => c.kind === 'call' && c.name === 'write')
        .length,
      1,
    );
  } finally {
    await fixture.close();
  }
}, 15_000);
