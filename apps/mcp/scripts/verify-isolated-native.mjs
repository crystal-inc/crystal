import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const directory = await mkdtemp(join(tmpdir(), 'crystal-isolated-mcp-'));
const backendRequests = [];
const backend = createServer((request, response) => {
  backendRequests.push(request.url);
  response.writeHead(503).end();
});
let child;
let lines;
let stderr = '';
const replies = [];
async function next() {
  const deadline = Date.now() + 5000;
  while (!replies.length) {
    if (child.exitCode !== null)
      throw Error(`Isolated MCP exited ${child.exitCode}: ${stderr}`);
    if (Date.now() >= deadline)
      throw Error('Isolated native control reply timed out');
    await delay(10);
  }
  return replies.shift();
}
function send(input) {
  child.stdin.write(JSON.stringify(input) + '\n');
}
async function request(origin, path, options = {}) {
  return fetch(origin + path, {
    ...options,
    signal: AbortSignal.timeout(5000),
  });
}
try {
  await new Promise((resolve, reject) => {
    backend.once('error', reject);
    backend.listen(0, '127.0.0.1', resolve);
  });
  const address = backend.address();
  assert.ok(address && typeof address !== 'string');
  child = spawn(
    process.execPath,
    [fileURLToPath(new URL('../dist/mcp.mjs', import.meta.url)), '--native'],
    {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        HOME: directory,
        CODEX_HOME: join(directory, 'codex'),
        CLAUDE_CONFIG_DIR: join(directory, 'claude'),
        XDG_CONFIG_HOME: join(directory, 'config'),
        XDG_DATA_HOME: join(directory, 'data'),
        XDG_CACHE_HOME: join(directory, 'cache'),
        APPDATA: join(directory, 'appdata'),
        LOCALAPPDATA: join(directory, 'localappdata'),
        TMPDIR: directory,
        TMP: directory,
        TEMP: directory,
        PATH: process.env.PATH ?? '',
      },
    },
  );
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  lines = createInterface({ input: child.stdout });
  lines.on('line', (line) => replies.push(JSON.parse(line)));
  const dataDirectory = join(directory, 'relay');
  send({
    apiOrigin: `http://127.0.0.1:${address.port}`,
    hostOrigin: 'tauri://localhost',
    dataDirectory,
    clientName: 'Crystal isolated verification',
    port: 0,
    configureClients: false,
  });
  const connection = await next();
  assert.deepEqual(connection.clients, []);
  assert.match(connection.origin, /^http:\/\/127\.0\.0\.1:[1-9][0-9]*$/);
  const saved = JSON.parse(
    await readFile(join(dataDirectory, 'connection.json'), 'utf8'),
  );
  assert.equal(saved.origin, connection.origin);
  const binding = {
    ...(await (await request(connection.origin, '/host/challenge')).json()),
    hostId: randomUUID(),
  };
  const id = randomUUID();
  send({
    id,
    action: 'authorize-local-host',
    binding,
    scope: {
      userId: 'isolated-user',
      sessionId: 'isolated-session',
      libraryId: 'local-library',
      documentId: 'local-document',
    },
    expiresAt: Date.now() + 60_000,
  });
  const reply = await next();
  assert.equal(reply.id, id);
  assert.equal(reply.error, undefined);
  assert.equal(reply.result.kind, 'local');
  assert.deepEqual(reply.result.claims.binding, binding);
  const registered = await request(connection.origin, '/host/register', {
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
  const registration = await registered.json();
  assert.deepEqual(Object.keys(registration).sort(), [
    'expiresAt',
    'hostToken',
  ]);
  const headers = {
    Origin: 'tauri://localhost',
    Authorization: 'Bearer ' + registration.hostToken,
    'content-type': 'application/json',
  };
  const renewed = await request(connection.origin, '/host/renew', {
    method: 'POST',
    headers,
    body: JSON.stringify({ authorization: reply.result }),
  });
  assert.equal(renewed.status, 200);
  assert.deepEqual(await renewed.json(), {
    expiresAt: reply.result.claims.expiresAt,
  });
  const resolvedId = randomUUID();
  send({ id: resolvedId, action: 'resolve' });
  assert.deepEqual(await next(), { id: resolvedId, result: connection });
  assert.equal(
    (
      await request(connection.origin, '/host/disconnect', {
        method: 'POST',
        headers,
      })
    ).status,
    204,
  );
  assert.deepEqual(backendRequests, []);
  assert.equal(saved.proof, undefined);
  console.log(
    'PASS: assigned native port, no client configuration, native-only local proof admission/renewal, zero backend requests',
  );
} finally {
  if (child?.exitCode === null) {
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    try {
      await exited;
    } finally {
      clearTimeout(timer);
    }
  }
  lines?.close();
  backend.closeAllConnections();
  if (backend.listening)
    await new Promise((resolve, reject) =>
      backend.close((error) => (error ? reject(error) : resolve())),
    );
  await rm(directory, { recursive: true, force: true });
}
