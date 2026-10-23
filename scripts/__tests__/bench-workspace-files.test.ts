import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import {
  benchWorkspaceFileMiddleware,
  benchWorkspaceFilesPlugin,
} from '../bench-workspace-files';
test('development files serve only prepared, allowlisted scenes and leave normal routes alone', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'crystal-bench-files-'));
  await writeFile(join(directory, 'modern-1k.crystal'), 'prepared archive');
  const middleware = benchWorkspaceFileMiddleware(directory);
  const server = createServer((req, res) =>
    middleware(req, res, () => {
      res.statusCode = 418;
      res.end('normal route');
    }),
  );
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No port');
    const url = `http://127.0.0.1:${address.port}`;
    const ready = await fetch(
      url + '/__dev/bench-workspaces/modern-1k.crystal',
    );
    assert.equal(ready.status, 200);
    assert.equal(await ready.text(), 'prepared archive');
    assert.equal(ready.headers.get('cache-control'), 'no-store');
    assert.equal(
      (await fetch(url + '/__dev/bench-workspaces/modern-100k.crystal')).status,
      503,
    );
    assert.equal(
      (await fetch(url + '/__dev/bench-workspaces/secret.crystal')).status,
      404,
    );
    assert.equal(
      (
        await fetch(url + '/__dev/bench-workspaces/modern-1k.crystal', {
          method: 'POST',
        })
      ).status,
      404,
    );
    assert.equal((await fetch(url + '/rpc/catalog/state')).status, 418);
    assert.equal(benchWorkspaceFilesPlugin(directory).apply, 'serve');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
