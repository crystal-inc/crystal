import assert from 'node:assert/strict';
import { readFile, writeFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'vitest';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { NativeFixture } from './_nativeLocalHost';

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
        scope: { userId: 'u', sessionId: 's', libraryId: 'l', documentId: 'd' },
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
