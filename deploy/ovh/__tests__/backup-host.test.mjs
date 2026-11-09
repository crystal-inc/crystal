import test from 'node:test';
import assert from 'node:assert/strict';
import {
  symlinkSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHost } from '../backups/host.mjs';
function fixture(t, { failure } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'crystal-backup-host-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stateDir = join(root, 'state'),
    repository = join(root, 'repo'),
    releaseDir = join(root, 'release');
  mkdirSync(releaseDir);
  const calls = [];
  const cancellation = new AbortController();
  const acquireLease = async () => {
    calls.push('lease acquire');
    if (failure === 'unavailable') throw Error('API capture not available');
    return {
      signal: cancellation.signal,
      async release() {
        calls.push('lease release');
        cancellation.signal.throwIfAborted();
      },
      close() {
        calls.push('lease close');
      },
    };
  };
  const command = async (program, args, options = {}) => {
    calls.push([program, ...args].join(' '));
    if (program === 'systemctl')
      throw Error('Backup must not manage API service');
    if (failure === 'cleanup' && args[0] === 'ps')
      return { code: 1, stdout: '' };
    if (args.includes('pg_dump')) {
      if (failure === 'dump') return { code: 1, stdout: '' };
      writeFileSync(options.outputFile, 'synthetic dump');
    }
    if (args.includes('pg_dumpall')) {
      if (failure === 'roles') return { code: 1, stdout: '' };
      writeFileSync(
        options.outputFile,
        failure === 'empty-roles' ? '' : 'CREATE ROLE crystal_read_only;\n',
      );
    }
    if (args.includes('sync')) {
      if (failure === 'lost') {
        cancellation.abort();
        options.signal.throwIfAborted();
      }
      if (failure === 'objects') return { code: 1, stdout: '' };
      writeFileSync(
        join(stateDir, 'staging/objects/fixture'),
        'synthetic object',
      );
    }
    if (program === 'restic' && args[0] === 'snapshots')
      return { code: 0, stdout: '[]' };
    return { code: 0, stdout: '' };
  };
  const host = createHost({
    stateDir,
    repository,
    releaseDir,
    command,
    minFreeBytes: 0,
    acquireLease,
  });
  return { host, calls, root, stateDir, acquireLease };
}
test('capture includes cluster role definitions needed to restore database grants', async (t) => {
  const h = fixture(t);
  await h.host.capture({
    run: 'roles',
    at: new Date().toISOString(),
    kind: 'daily',
  });
  const path = join(h.stateDir, 'staging/postgres-roles.sql');
  assert.ok(
    existsSync(path),
    'database dump alone cannot recreate referenced PostgreSQL roles',
  );
  const roles = h.calls.findIndex((call) => call.includes('pg_dumpall'));
  const release = h.calls.indexOf('lease release');
  assert.ok(roles >= 0 && roles < release);
  assert.ok(h.calls[roles].includes('--roles-only'));
  assert.ok(h.calls[roles].includes('--no-role-passwords'));
});

for (const failure of ['roles', 'empty-roles'])
  test(`invalid role export invalidates capture and releases the storage lease (${failure})`, async (t) => {
    const h = fixture(t, { failure });
    await assert.rejects(
      h.host.capture({
        run: 'roles',
        at: new Date().toISOString(),
        kind: 'daily',
      }),
    );
    assert.ok(h.calls.includes('lease close'));
    assert.ok(!h.calls.includes('lease release'));
  });

for (const failure of [undefined, 'dump', 'objects'])
  test(`API is never stopped during coherent export (${failure ?? 'success'})`, async (t) => {
    const h = fixture(t, { failure });
    if (failure)
      await assert.rejects(
        h.host.capture({
          run: 'fixture',
          at: new Date().toISOString(),
          kind: 'daily',
        }),
      );
    else
      assert.ok(
        (
          await h.host.capture({
            run: 'fixture',
            at: new Date().toISOString(),
            kind: 'daily',
          })
        ).bytes > 0,
      );
    assert.ok(!h.calls.some((call) => call.startsWith('systemctl')));
    const acquired = h.calls.indexOf('lease acquire');
    const dump = h.calls.findIndex((c) => c.includes('pg_dump'));
    const closed = h.calls.indexOf('lease close');
    assert.ok(acquired >= 0 && acquired < dump && dump < closed);
    if (!failure) assert.ok(h.calls.indexOf('lease release') > dump);
    assert.equal(existsSync(join(h.stateDir, 'capture.json')), false);
  });
test('an unavailable or legacy API blocks capture without a stop/start fallback', async (t) => {
  const h = fixture(t, { failure: 'unavailable' });
  await assert.rejects(
    h.host.capture({
      run: 'fixture',
      at: new Date().toISOString(),
      kind: 'daily',
    }),
  );
  assert.deepEqual(h.calls, ['lease acquire']);
});
test('a lease lost during object copying invalidates export and still releases control', async (t) => {
  const h = fixture(t, { failure: 'lost' });
  await assert.rejects(
    h.host.capture({
      run: 'fixture',
      at: new Date().toISOString(),
      kind: 'daily',
    }),
  );
  assert.ok(h.calls.includes('lease close'));
  assert.ok(!h.calls.includes('lease release'));
});
test('container cleanup failure cannot leave the storage lease held', async (t) => {
  const h = fixture(t, { failure: 'cleanup' });
  await assert.rejects(
    h.host.capture({
      run: 'fixture',
      at: new Date().toISOString(),
      kind: 'daily',
    }),
  );
  assert.ok(h.calls.includes('lease close'));
  assert.equal(existsSync(join(h.stateDir, 'capture.json')), true);
});
test('recover removes an interrupted export container without touching API', async (t) => {
  const h = fixture(t);
  writeFileSync(
    join(h.stateDir, 'capture.json'),
    JSON.stringify({ container: 'crystal-backup-fixture' }),
  );
  await h.host.recover();
  assert.equal(existsSync(join(h.stateDir, 'capture.json')), false);
  assert.ok(!h.calls.some((call) => call.startsWith('systemctl')));
});
test('local repository cannot overlap staging, state directory or root', (t) => {
  const h = fixture(t);
  for (const repository of [
    '/',
    h.stateDir,
    join(h.stateDir, 'staging'),
    's3:https://example.test/bucket',
  ])
    assert.throws(() =>
      createHost({
        stateDir: h.stateDir,
        repository,
        releaseDir: join(h.root, 'release'),
      }),
    );
});
test('canonical aliases cannot place the repository inside staging or make state the filesystem root', (t) => {
  const h = fixture(t);
  const alias = join(h.root, 'alias');
  symlinkSync(h.stateDir, alias);
  const repository = join(alias, 'staging/repo');
  mkdirSync(repository, { recursive: true });
  writeFileSync(join(repository, 'must-survive'), 'existing backup');
  assert.throws(() =>
    createHost({
      stateDir: h.stateDir,
      repository,
      releaseDir: join(h.root, 'release'),
    }),
  );
  assert.equal(
    readFileSync(join(repository, 'must-survive'), 'utf8'),
    'existing backup',
  );
  assert.throws(() =>
    createHost({
      stateDir: '/',
      repository: join(h.root, 'repo'),
      releaseDir: join(h.root, 'release'),
    }),
  );
});
for (const writer of ['pg_dump', 'pg_dumpall', 'sync'])
  test(`growing export (${writer}) is cancelled at the reserve and releases storage`, async (t) => {
    const h = fixture(t);
    let free = 1000;
    const calls = [];
    const host = createHost({
      stateDir: h.stateDir,
      repository: join(h.root, 'repo'),
      releaseDir: join(h.root, 'release'),
      minFreeBytes: 100,
      freeBytes: () => free,
      acquireLease: h.acquireLease,
      command: async (program, args, options = {}) => {
        calls.push([program, ...args].join(' '));
        if (args.includes('pg_dump') || args.includes('pg_dumpall'))
          writeFileSync(options.outputFile, 'synthetic');
        if (args.includes(writer)) {
          free = 20;
          options.guard?.();
        }
        return { code: 0, stdout: '' };
      },
    });
    await assert.rejects(
      host.capture({
        run: 'fixture',
        at: new Date().toISOString(),
        kind: 'daily',
      }),
    );
    assert.ok(h.calls.includes('lease close'));
    assert.ok(!calls.some((call) => call.startsWith('systemctl')));
  });
