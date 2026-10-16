import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { acquireLocalRelay } from '../src/localRelayConnection.ts';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

function launch(path, options) {
  const child = spawn(
    process.execPath,
    [
      '--import',
      'tsx',
      fileURLToPath(new URL('./_relayConnectionWorker.mjs', import.meta.url)),
      path,
      JSON.stringify(options),
    ],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  );
  const lines = createInterface({ input: child.stdout });
  let started, ready;
  const starting = new Promise((resolve) => {
    started = resolve;
  });
  const selected = new Promise((resolve, reject) => {
    ready = resolve;
    child.once('exit', (code) =>
      reject(new Error('Worker exited before selection: ' + code)),
    );
  });
  lines.on('line', (line) => {
    const value = JSON.parse(line);
    if (value.phase === 'started') started();
    else ready(value);
  });
  return { child, starting, selected };
}

test('selection and publication stay exclusive when a foreign port frees mid-probe', async () => {
  const directory = await mkdtemp('/private/tmp/crystal-relay-selection-');
  let respond, requestSeen;
  const seen = new Promise((resolve) => {
    requestSeen = resolve;
  });
  const foreign = createServer((_request, response) => {
    respond = response;
    requestSeen();
  });
  let first, second;
  const workers = [];
  try {
    foreign.listen(0, '127.0.0.1');
    await once(foreign, 'listening');
    const origin = `http://127.0.0.1:${foreign.address().port}`;
    const path = join(directory, 'connection.json');
    const options = {
      configuration: {
        origin,
        apiOrigin: 'https://api.crystal.design',
        hostOrigins: ['tauri://localhost'],
      },
      useSavedOrigin: true,
    };
    const workerA = launch(path, options);
    workers.push(workerA);
    await seen;
    foreign.close();
    const workerB = launch(path, options);
    workers.push(workerB);
    await workerB.starting;
    await delay(150);
    respond.end('foreign application');
    [first, second] = await Promise.all([workerA.selected, workerB.selected]);
    assert.equal(first.origin, second.origin);
    assert.equal([first, second].filter((relay) => relay.owned).length, 1);
    assert.equal(JSON.parse(await readFile(path, 'utf8')).origin, first.origin);
  } finally {
    foreign.closeAllConnections();
    foreign.close();
    for (const { child } of workers) {
      const exited = once(child, 'exit');
      child.stdin.end();
      await exited;
    }
    await rm(directory, { recursive: true, force: true });
  }
});

test('restarts at the saved selected address when its owner has stopped', async () => {
  const directory = await mkdtemp('/private/tmp/crystal-relay-restart-');
  const path = join(directory, 'connection.json');
  const configuration = {
    origin: 'http://127.0.0.1:0',
    apiOrigin: 'https://api.crystal.design',
    hostOrigins: ['tauri://localhost'],
  };
  let restarted;
  const original = await acquireLocalRelay(path, async () => {}, {
    configuration,
    useSavedOrigin: false,
  });
  try {
    await original.close();
    restarted = await acquireLocalRelay(path, async () => {}, {
      configuration,
      useSavedOrigin: true,
    });
    assert.equal(restarted.origin, original.origin);
    assert.equal(restarted.owned, true);
  } finally {
    await restarted?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
