import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { ensureLocalRelay } from '../src/ensureLocalRelay.ts';
import { startLocalServer } from '../src/localServer.ts';

const credential = () => randomBytes(32).toString('base64url');
const config = (origin) => ({
  origin,
  apiOrigin: 'https://api.crystal.design',
  hostOrigins: ['tauri://localhost'],
});
const saveCatalog = async () => {};

async function foreignListener(t, respond) {
  const headers = [];
  const server = createServer((request, response) => {
    headers.push(request.headers);
    respond(response);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  return { origin: `http://127.0.0.1:${server.address().port}`, headers };
}

test('skips a foreign HTTP listener without sending it the credential', async (t) => {
  const foreign = await foreignListener(t, (response) =>
    response.end('another app'),
  );
  const relay = await ensureLocalRelay(
    config(foreign.origin),
    credential(),
    saveCatalog,
  );
  t.after(() => relay.close());
  assert.equal(
    relay.origin,
    `http://127.0.0.1:${Number(new URL(foreign.origin).port) + 1}`,
  );
  assert.equal(relay.owned, true);
  assert.equal(foreign.headers.length, 1);
  assert.equal(foreign.headers[0].authorization, undefined);
});

test('skips an occupied port whose listener does not answer HTTP', async (t) => {
  const foreign = await foreignListener(t, () => {});
  const relay = await ensureLocalRelay(
    config(foreign.origin),
    credential(),
    saveCatalog,
  );
  t.after(() => relay.close());
  assert.notEqual(relay.origin, foreign.origin);
});

test('reuses a compatible authenticated relay without taking ownership', async (t) => {
  const key = credential();
  const owner = await ensureLocalRelay(
    config('http://127.0.0.1:0'),
    key,
    saveCatalog,
  );
  t.after(() => owner.close());
  const reused = await ensureLocalRelay(config(owner.origin), key, saveCatalog);
  assert.equal(reused.origin, owner.origin);
  assert.equal(reused.owned, false);
  await reused.close();
  assert.equal((await fetch(owner.origin + '/health')).status, 200);
});

for (const mismatch of ['credential', 'backend', 'editor origins']) {
  test(`skips a Crystal relay with a different ${mismatch}`, async (t) => {
    const key = credential();
    const owner = await startLocalServer({
      port: 0,
      apiOrigin: 'https://api.crystal.design',
      hostOrigins: ['tauri://localhost'],
      credential: key,
    });
    t.after(() => owner.close());
    const requested = config(owner.origin);
    if (mismatch === 'backend') requested.apiOrigin = 'https://other.example';
    if (mismatch === 'editor origins')
      requested.hostOrigins.push('http://localhost:5173');
    const relay = await ensureLocalRelay(
      requested,
      mismatch === 'credential' ? credential() : key,
      saveCatalog,
    );
    t.after(() => relay.close());
    assert.notEqual(relay.origin, owner.origin);
    assert.equal(relay.owned, true);
  });
}

test('reuses the saved live relay even when the initial port is now free', async (t) => {
  const key = credential();
  const owner = await ensureLocalRelay(
    config('http://127.0.0.1:0'),
    key,
    saveCatalog,
  );
  t.after(() => owner.close());
  const reused = await ensureLocalRelay(
    config('http://127.0.0.1:0'),
    key,
    saveCatalog,
    owner.origin,
  );
  t.after(() => reused.close());
  assert.equal(reused.origin, owner.origin);
  assert.equal(reused.owned, false);
});

test('starts at the saved port when its previous owner has stopped', async (t) => {
  const key = credential();
  const previous = await ensureLocalRelay(
    config('http://127.0.0.1:0'),
    key,
    saveCatalog,
  );
  await previous.close();
  const relay = await ensureLocalRelay(
    config('http://127.0.0.1:0'),
    key,
    saveCatalog,
    previous.origin,
  );
  t.after(() => relay.close());
  assert.equal(relay.origin, previous.origin);
  assert.equal(relay.owned, true);
});
