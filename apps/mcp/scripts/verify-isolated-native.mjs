import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
const directory = await mkdtemp(join(tmpdir(), 'crystal-isolated-mcp-'));
const child = spawn(
  process.execPath,
  [fileURLToPath(new URL('../dist/mcp.mjs', import.meta.url)), '--native'],
  { stdio: ['pipe', 'pipe', 'pipe'] },
);
let stderr = '';
child.stderr.on('data', (chunk) => {
  stderr += chunk;
});
const lines = createInterface({ input: child.stdout });
try {
  const ready = Promise.race([
    once(lines, 'line').then(([line]) => JSON.parse(line)),
    once(child, 'exit').then(([code]) => {
      throw Error(`Isolated MCP exited ${code}: ${stderr}`);
    }),
  ]);
  child.stdin.write(
    JSON.stringify({
      apiOrigin: 'http://localhost:3021',
      hostOrigin: 'tauri://localhost',
      dataDirectory: directory,
      clientName: 'Crystal isolated verification',
      port: 0,
      configureClients: false,
    }) + '\n',
  );
  const connection = await ready;
  assert.deepEqual(connection.clients, []);
  assert.match(connection.origin, /^http:\/\/127\.0\.0\.1:[1-9][0-9]*$/);
  const saved = JSON.parse(
    await readFile(join(directory, 'connection.json'), 'utf8'),
  );
  assert.equal(saved.origin, connection.origin);
  console.log(
    'PASS: isolated native relay uses an assigned port and does not configure external clients',
  );
} finally {
  child.kill('SIGTERM');
  if (child.exitCode === null) await once(child, 'exit');
  lines.close();
  await rm(directory, { recursive: true, force: true });
}
