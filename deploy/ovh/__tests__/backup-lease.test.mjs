import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { mkdtempSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireCaptureLease } from '../backups/capture-lease.mjs';

async function fixture(t, handler) {
  const root = mkdtempSync(join(tmpdir(), 'backup-lease-'));
  const path = join(root, 'control.sock');
  const sockets = new Set();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    handler(socket);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, resolve);
  });
  chmodSync(path, 0o600);
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });
  return path;
}

test('capture requires a live lease and a confirmed release before success', async (t) => {
  const messages = [];
  const path = await fixture(t, (socket) =>
    socket.on('data', (chunk) => {
      const action = JSON.parse(chunk.toString()).action;
      messages.push(action);
      socket.write(
        JSON.stringify({
          version: 1,
          state: action === 'freeze' ? 'frozen' : 'released',
        }) + '\n',
      );
    }),
  );
  const lease = await acquireCaptureLease(path);
  assert.equal(lease.signal.aborted, false);
  await lease.release();
  lease.close();
  assert.deepEqual(messages, ['freeze', 'release']);
  assert.equal(lease.signal.aborted, false);
});

test('connection loss aborts a capture and cannot be acknowledged as success', async (t) => {
  let connection;
  const path = await fixture(t, (socket) => {
    connection = socket;
    socket.once('data', () => socket.write('{"version":1,"state":"frozen"}\n'));
  });
  const lease = await acquireCaptureLease(path);
  const aborted = new Promise((resolve) =>
    lease.signal.addEventListener('abort', resolve, { once: true }),
  );
  connection.destroy();
  await aborted;
  await assert.rejects(lease.release());
  lease.close();
});

test('a missing or incompatible control endpoint never falls back to stopping API', async (t) => {
  const path = await fixture(t, (socket) =>
    socket.once('data', () => socket.end('{"version":2,"state":"frozen"}\n')),
  );
  await assert.rejects(acquireCaptureLease(path));
  await assert.rejects(acquireCaptureLease(path + '-missing'));
});

test('an external cancellation closes the lease connection', async (t) => {
  const path = await fixture(t, (socket) =>
    socket.once('data', () => socket.write('{"version":1,"state":"frozen"}\n')),
  );
  const cancellation = new AbortController();
  const lease = await acquireCaptureLease(path, {
    signal: cancellation.signal,
  });
  cancellation.abort();
  assert.equal(lease.signal.aborted, true);
  await assert.rejects(lease.release());
  lease.close();
});
