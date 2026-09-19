import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { requireFreePort } from './native-dev-ports.mjs';

for (const host of ['127.0.0.1', '::1']) {
  test(`rejects an occupied localhost port on ${host}`, async (t) => {
    const existing = createServer();
    await new Promise((resolve, reject) => {
      existing.once('error', reject);
      existing.listen({ host, port: 0 }, resolve);
    });
    t.after(() => new Promise((resolve) => existing.close(resolve)));
    const address = existing.address();
    assert.ok(address && typeof address !== 'string');
    await assert.rejects(requireFreePort(address.port), /occupied/);
    assert.equal(
      existing.listening,
      true,
      'preflight must leave the existing session alone',
    );
  });
}

test('allows a port after the previous listener has closed', async () => {
  const previous = createServer();
  await new Promise((resolve, reject) => {
    previous.once('error', reject);
    previous.listen({ host: '127.0.0.1', port: 0 }, resolve);
  });
  const address = previous.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise((resolve) => previous.close(resolve));
  await requireFreePort(address.port);
});
