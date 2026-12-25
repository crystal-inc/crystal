import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'vitest';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { NativeFixture, fixtureImage, until } from './_nativeLocalHost';

// The fixture simulates an external editor only. The real shared-tool/Yjs/image
// integration is verified by the private helper protocol suite, not these results.
test.each(['Free', 'Pro'])(
  'native local admission and stdio tools work with an unreachable backend (%s local account)',
  async () => {
    const fixture = new NativeFixture();
    try {
      await fixture.initialize();
      const connection = await fixture.start();
      assert.deepEqual(connection.clients, []);
      assert.match(connection.origin, /^http:\/\/127\.0\.0\.1:[1-9][0-9]*$/);
      const saved = JSON.parse(await readFile(fixture.connectionPath, 'utf8'));
      assert.equal(saved.origin, connection.origin);
      const admission = await fixture.proof();
      const host = await fixture.host(admission);
      // Correlated proof replies and the uncorrelated legacy resolve response
      // must not confuse discovery, including when used around a host poll.
      assert.deepEqual(await fixture.legacyResolve(), connection);
      assert.deepEqual(
        await fixture.control({ action: 'resolve' }),
        connection,
      );
      const client = await fixture.client('local-first');
      const second = await fixture.client('local-second');
      assert.deepEqual(client.getServerVersion()?.icons, [
        {
          src: 'https://crystal.design/icon.svg',
          mimeType: 'image/svg+xml',
          sizes: ['any'],
        },
      ]);
      assert.equal(
        client.getInstructions(),
        'Shared catalog at isolated editor boundary',
      );
      assert.deepEqual(
        (await client.listTools()).tools.map((tool) => tool.name),
        ['write', 'read', 'look', 'complete_node_work'],
      );
      const write = CallToolResultSchema.parse(
        await client.callTool({
          name: 'write',
          arguments: { nodeId: 'first', value: 'local edit' },
        }),
      );
      const firstWrite = host.commands.find(
        (command) => command.kind === 'call' && command.name === 'write',
      );
      assert.ok(firstWrite?.kind === 'call');
      assert.deepEqual(write.structuredContent?.activity, {
        state: 'working',
        connectionId: firstWrite.connectionId,
      });
      assert.deepEqual(firstWrite.input, {
        nodeId: 'first',
        value: 'local edit',
      });
      assert.ok(firstWrite.deadline > Date.now());
      const read = CallToolResultSchema.parse(
        await client.callTool({ name: 'read', arguments: { nodeId: 'first' } }),
      );
      assert.deepEqual(read.structuredContent, {
        nodeId: 'first',
        value: 'local edit',
      });
      const look = CallToolResultSchema.parse(
        await client.callTool({
          name: 'look',
          arguments: { nodeId: 'first' },
        }),
      );
      assert.deepEqual(look.content[0], {
        type: 'image',
        mimeType: 'image/png',
        data: fixtureImage,
      });
      assert.equal(look.content.length, 3);
      const fileText = look.content[1];
      assert.ok(fileText?.type === 'text');
      assert.ok(fileText.text.startsWith('Image file: '));
      const path = fileText.text.slice('Image file: '.length);
      assert.ok(
        path.startsWith(
          join(await realpath(fixture.home), 'relay/image-artifacts') + '/',
        ),
      );
      assert.equal((await readFile(path)).toString('base64'), fixtureImage);
      const resource = look.content[2];
      assert.ok(resource?.type === 'resource_link');
      assert.deepEqual(
        (await client.readResource({ uri: resource.uri })).contents,
        [
          {
            uri: resource.uri,
            mimeType: 'image/png',
            blob: fixtureImage,
          },
        ],
      );
      await assert.rejects(
        second.readResource({ uri: resource.uri }),
        /unavailable/,
      );
      const completed = CallToolResultSchema.parse(
        await client.callTool({
          name: 'complete_node_work',
          arguments: { nodeId: 'first' },
        }),
      );
      assert.deepEqual(completed.structuredContent, {
        nodeId: 'first',
        state: 'complete',
      });
      assert.equal(host.claims.get(firstWrite.connectionId)?.size, 0);
      await client.callTool({
        name: 'write',
        arguments: { nodeId: 'first', value: 'first owns' },
      });
      await second.callTool({
        name: 'write',
        arguments: { nodeId: 'second', value: 'second owns' },
      });
      const secondWrite = host.commands.find(
        (command) =>
          command.kind === 'call' &&
          command.name === 'write' &&
          command.input.nodeId === 'second',
      );
      assert.ok(secondWrite?.kind === 'call');
      assert.notEqual(secondWrite.connectionId, firstWrite.connectionId);
      await client.close();
      await until(() => {
        host.check();
        return !host.claims.has(firstWrite.connectionId);
      }, 'only first connection released');
      assert.deepEqual(
        [...(host.claims.get(secondWrite.connectionId) ?? [])],
        ['second'],
      );
      assert.equal(
        host.commands.filter(
          (command) =>
            command.kind === 'release-connection' &&
            command.connectionId === secondWrite.connectionId,
        ).length,
        0,
      );
      assert.equal(
        CallToolResultSchema.parse(
          await second.callTool({
            name: 'read',
            arguments: { nodeId: 'second' },
          }),
        ).structuredContent?.value,
        'second owns',
      );
      await second.close();
      await until(() => {
        host.check();
        return !host.claims.has(secondWrite.connectionId);
      }, 'second connection released');
      // Renewal has only local proof expiry, with no hosted grant in the response.
      const renewed = await fetch(connection.origin + '/host/renew', {
        method: 'POST',
        headers: host.headers,
        body: JSON.stringify({ authorization: admission.authorization }),
        signal: AbortSignal.timeout(5000),
      });
      assert.equal(renewed.status, 200);
      assert.deepEqual(await renewed.json(), {
        expiresAt: admission.authorization.claims.expiresAt,
      });
      assert.deepEqual(fixture.backendRequests, []);
      assert.equal(
        (
          await readFile(join(fixture.home, 'relay/client-token'), 'utf8')
        ).includes(admission.authorization.proof),
        false,
      );
      host.check();
    } finally {
      await fixture.close();
    }
  },
  20_000,
);

test('native relay restart rejects old local proofs and host tokens without replaying an uncertain write', async () => {
  const fixture = new NativeFixture();
  try {
    await fixture.initialize();
    await fixture.start();
    const admission = await fixture.proof();
    const host = await fixture.host(admission);
    const client = await fixture.client('restart-survivor');
    host.holdWrites = true;
    // Record the outcome immediately so a transport rejection cannot become an
    // unhandled promise while we terminate the relay after delivery.
    const pending = client
      .callTool(
        {
          name: 'write',
          arguments: { nodeId: 'uncertain', value: 'landed once' },
        },
        undefined,
        { timeout: 5000 },
      )
      .then(
        (result) => ({ result }),
        (error) => ({ error }),
      );
    await until(
      () => host.nodes.get('uncertain') === 'landed once',
      'write delivered before transport ends',
    );
    await host.close();
    await fixture.stop();
    const outcome = await pending;
    if ('result' in outcome)
      assert.equal(CallToolResultSchema.parse(outcome.result).isError, true);
    else assert.ok(outcome.error);
    await fixture.start();
    const oldProofRegistration = await fixture.register(admission);
    assert.equal(oldProofRegistration.status, 401);
    const oldPoll = await fetch(fixture.connection.origin + '/host/poll', {
      headers: host.headers,
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(oldPoll.status, 401);
    const freshAdmission = await fixture.proof();
    assert.notEqual(
      freshAdmission.authorization.claims.binding.relayId,
      admission.authorization.claims.binding.relayId,
    );
    const fresh = await fixture.host(freshAdmission);
    // Carry only external editor state across the relay restart, never a call.
    for (const [key, value] of host.nodes) fresh.nodes.set(key, value);
    const read = CallToolResultSchema.parse(
      await client.callTool(
        { name: 'read', arguments: { nodeId: 'uncertain' } },
        undefined,
        { timeout: 5000 },
      ),
    );
    assert.deepEqual(read.structuredContent, {
      nodeId: 'uncertain',
      value: 'landed once',
    });
    const deliveredWriteCalls = [...host.commands, ...fresh.commands].filter(
      (command) => command.kind === 'call' && command.name === 'write',
    ).length;
    assert.equal(deliveredWriteCalls, 1);
    await client.close();
    await until(
      () =>
        fresh.commands.some((command) => command.kind === 'release-connection'),
      'reconnected client released',
    );
    assert.deepEqual(fixture.backendRequests, []);
  } finally {
    await fixture.close();
  }
}, 20_000);

test('native hosted stdio transport still verifies grants and denies revoked authorization', async () => {
  const fixture = new NativeFixture();
  try {
    await fixture.initialize();
    await fixture.start();
    fixture.hostedAllowed = true;
    const host = await fixture.host({
      hostId: randomUUID(),
      grant: 'fixture-grant',
    });
    const client = await fixture.client('hosted-client');
    await client.listTools();
    await client.callTool({ name: 'read', arguments: { nodeId: 'hosted' } });
    assert.ok(fixture.backendRequests.length >= 4);
    assert.ok(
      fixture.backendRequests.every(
        (request) =>
          request.path === '/mcp/host-grants/verify' &&
          request.authorization === 'Bearer fixture-grant',
      ),
    );
    const before = fixture.backendRequests.length;
    fixture.hostedAllowed = false;
    // Deny the next explicit hosted poll. Stop the fixture's current poll first
    // so it cannot mask the requested authentication failure.
    await host.close();
    const denied = await fetch(fixture.connection.origin + '/host/poll', {
      headers: host.headers,
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(denied.status, 401);
    assert.ok(fixture.backendRequests.length > before);
    const delivered = host.commands.filter(
      (command) => command.kind === 'call' && command.name === 'write',
    ).length;
    await assert.rejects(
      client.callTool(
        { name: 'write', arguments: { nodeId: 'hosted', value: 'denied' } },
        undefined,
        { timeout: 5000 },
      ),
      /No signed-in Crystal is connected/,
    );
    assert.equal(
      host.commands.filter(
        (command) => command.kind === 'call' && command.name === 'write',
      ).length,
      delivered,
    );
  } finally {
    await fixture.close();
  }
}, 20_000);
