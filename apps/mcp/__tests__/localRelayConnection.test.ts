import assert from 'node:assert/strict';
import { portOf, closeServer } from './_http';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test, vi } from 'vitest';
import { acquireLocalRelay } from '../src/localRelayConnection.js';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

function launch(
  path: string,
  options: NonNullable<Parameters<typeof acquireLocalRelay>[2]>,
) {
  const child = spawn(
    process.execPath,
    [
      '--import',
      'tsx',
      fileURLToPath(new URL('./_relayConnectionWorker.ts', import.meta.url)),
      path,
      JSON.stringify(options),
    ],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  );
  const lines = createInterface({ input: child.stdout });
  let started!: () => void;
  let ready!: (selection: { origin: string; owned: boolean }) => void;
  const starting = new Promise<void>((resolve) => {
    started = resolve;
  });
  const selected = new Promise<{ origin: string; owned: boolean }>(
    (resolve, reject) => {
      ready = resolve;
      child.once('exit', (code) =>
        reject(new Error('Worker exited before selection: ' + code)),
      );
    },
  );
  lines.on('line', (line) => {
    const value = JSON.parse(line);
    if (value.phase === 'started') started();
    else ready(value);
  });
  return { child, starting, selected };
}

test('selection and publication stay exclusive when a foreign port frees mid-probe', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'crystal-relay-selection-'));
  let respond: ServerResponse | undefined;
  let requestSeen!: () => void;
  const seen = new Promise<void>((resolve) => {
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
    const origin = `http://127.0.0.1:${portOf(foreign)}`;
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
    assert.ok(respond);
    respond.end('foreign application');
    [first, second] = await Promise.all([workerA.selected, workerB.selected]);
    assert.equal(first.origin, second.origin);
    assert.equal([first, second].filter((relay) => relay.owned).length, 1);
    assert.equal(JSON.parse(await readFile(path, 'utf8')).origin, first.origin);
  } finally {
    await closeServer(foreign);
    for (const { child } of workers) {
      const exited = once(child, 'exit');
      child.stdin.end();
      await exited;
    }
    await rm(directory, { recursive: true, force: true });
  }
});

async function freePort(): Promise<number> {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = portOf(server);
  await closeServer(server);
  return port;
}

test('a moved relay stays at its saved address while it serves there, else goes home', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'crystal-relay-restart-'));
  const path = join(directory, 'connection.json');
  const base = {
    apiOrigin: 'https://api.crystal.design',
    hostOrigins: ['tauri://localhost'],
  };
  const home = { ...base, origin: `http://127.0.0.1:${await freePort()}` };
  const moved = { ...base, origin: `http://127.0.0.1:${await freePort()}` };
  let original;
  let reused;
  let restarted;
  try {
    // The installation had to move once (its own port was taken).
    original = await acquireLocalRelay(path, async () => {}, {
      configuration: moved,
      useSavedOrigin: false,
    });
    // While that relay serves, a start keeps using it rather than starting a second one.
    reused = await acquireLocalRelay(path, async () => {}, {
      configuration: home,
      useSavedOrigin: true,
    });
    assert.equal(reused.origin, original.origin);
    assert.equal(reused.owned, false);
    await original.close();
    original = undefined;
    // Once it is gone, the installation goes back to its own address.
    restarted = await acquireLocalRelay(path, async () => {}, {
      configuration: home,
      useSavedOrigin: true,
    });
    assert.equal(restarted.origin, home.origin);
    assert.equal(restarted.owned, true);
    assert.equal(JSON.parse(await readFile(path, 'utf8')).origin, home.origin);
  } finally {
    await original?.close();
    await restarted?.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('a stdio relay move updates HTTP addresses without replacing a client’s bridge', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'crystal-relay-follow-'));
  const path = join(directory, 'connection.json');
  const codex = join(directory, 'codex');
  vi.stubEnv('HOME', directory);
  vi.stubEnv('CODEX_HOME', codex);
  const desktop = join(directory, 'Library/Application Support/Claude');
  const settings = join(desktop, 'claude_desktop_config.json');
  const original = JSON.stringify({
    mcpServers: {
      crystal: {
        command: '/installed/bin/node',
        args: ['/installed/mcp.mjs', '--stdio', '--connection', path],
      },
    },
  });
  const saved = `http://127.0.0.1:${await freePort()}`;
  // Something else took the installation's port while Crystal was closed.
  const foreign = createServer((_request, response) =>
    response.end('other app'),
  );
  foreign.listen(Number(new URL(saved).port), '127.0.0.1');
  await once(foreign, 'listening');
  let relay;
  try {
    await writeFile(
      path,
      JSON.stringify({
        apiOrigin: 'https://api.crystal.design',
        hostOrigins: ['tauri://localhost'],
        origin: saved,
        clientName: 'crystal',
      }),
    );
    await mkdir(desktop, { recursive: true });
    await writeFile(settings, original);
    await mkdir(codex);
    await writeFile(
      join(codex, 'config.toml'),
      `[mcp_servers.crystal]\nurl = "${saved}/mcp"\n`,
    );
    relay = await acquireLocalRelay(path, async () => {});
    assert.notEqual(relay.origin, saved);
    assert.equal(relay.owned, true);
    assert.equal(await readFile(settings, 'utf8'), original);
    assert.equal(
      await readFile(join(codex, 'config.toml'), 'utf8'),
      `[mcp_servers.crystal]\nurl = "${relay.origin}/mcp"\n`,
    );
  } finally {
    vi.unstubAllEnvs();
    await relay?.close();
    await closeServer(foreign);
    await rm(directory, { recursive: true, force: true });
  }
});
