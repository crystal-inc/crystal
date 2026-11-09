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
function fixture(t, { active = true, failure } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'crystal-backup-host-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stateDir = join(root, 'state'),
    repository = join(root, 'repo'),
    releaseDir = join(root, 'release');
  mkdirSync(releaseDir);
  const calls = [];
  let running = active;
  const command = async (program, args, options = {}) => {
    calls.push([program, ...args].join(' '));
    if (program === 'systemctl') {
      if (args[0] === 'is-active') return { code: running ? 0 : 3, stdout: '' };
      if (args[0] === 'stop') running = false;
      if (args[0] === 'start') {
        if (failure === 'restart') return { code: 1, stdout: '' };
        running = true;
      }
    }
    if (args.includes('pg_dump')) {
      if (failure === 'dump') return { code: 1, stdout: '' };
      writeFileSync(options.outputFile, 'synthetic dump');
    }
    if (args.includes('sync')) {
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
    health: async () => {},
  });
  return { host, calls, root, stateDir, running: () => running };
}
for (const failure of [undefined, 'dump', 'objects'])
  test(`API is restored after coherent export (${failure ?? 'success'})`, async (t) => {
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
    assert.equal(h.running(), true);
    const stop = h.calls.indexOf('systemctl stop crystal-api.service');
    const dump = h.calls.findIndex((c) => c.includes('pg_dump'));
    const resume = h.calls.indexOf('systemctl start crystal-api.service');
    assert.ok(stop >= 0 && stop < dump && dump < resume);
    assert.equal(existsSync(join(h.stateDir, 'paused.json')), false);
  });
test('API already stopped is never started by the backup', async (t) => {
  const h = fixture(t, { active: false });
  await h.host.capture({
    run: 'fixture',
    at: new Date().toISOString(),
    kind: 'daily',
  });
  assert.equal(h.running(), false);
  assert.ok(!h.calls.some((c) => c.startsWith('systemctl start')));
});
test('failed restart retains durable recovery marker and reports failure', async (t) => {
  const h = fixture(t, { failure: 'restart' });
  await assert.rejects(
    h.host.capture({
      run: 'fixture',
      at: new Date().toISOString(),
      kind: 'daily',
    }),
  );
  assert.equal(
    JSON.parse(readFileSync(join(h.stateDir, 'paused.json'))).resumeApi,
    true,
  );
});
test('recover restores interrupted pause before another job can start', async (t) => {
  const h = fixture(t, { active: false });
  writeFileSync(
    join(h.stateDir, 'paused.json'),
    JSON.stringify({ resumeApi: true, container: 'crystal-backup-fixture' }),
  );
  await h.host.recover();
  assert.equal(h.running(), true);
  assert.equal(existsSync(join(h.stateDir, 'paused.json')), false);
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
test('container cleanup failure still attempts to restart the previously running API', async (t) => {
  const h = fixture(t, { active: false });
  writeFileSync(
    join(h.stateDir, 'paused.json'),
    JSON.stringify({ resumeApi: true, container: 'crystal-backup-fixture' }),
  );
  const command = async (program, args) => {
    h.calls.push([program, ...args].join(' '));
    return { code: program === 'docker' ? 1 : 0, stdout: '' };
  };
  const recovery = createHost({
    stateDir: h.stateDir,
    repository: join(h.root, 'repo'),
    releaseDir: join(h.root, 'release'),
    command,
    health: async () => {},
  });
  await assert.rejects(recovery.recover());
  assert.ok(h.calls.includes('systemctl start crystal-api.service'));
  assert.equal(existsSync(join(h.stateDir, 'paused.json')), true);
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
for (const writer of ['pg_dump', 'sync'])
  test(`growing export (${writer}) is cancelled at the reserve and recovers API`, async (t) => {
    const h = fixture(t);
    let free = 1000;
    const calls = [];
    const host = createHost({
      stateDir: h.stateDir,
      repository: join(h.root, 'repo'),
      releaseDir: join(h.root, 'release'),
      minFreeBytes: 100,
      freeBytes: () => free,
      health: async () => {},
      command: async (program, args, options = {}) => {
        calls.push([program, ...args].join(' '));
        if (args.includes('pg_dump'))
          writeFileSync(options.outputFile, 'synthetic');
        if (args.includes(writer)) {
          free = 20;
          options.guard?.();
        }
        return {
          code:
            args[0] === 'is-active'
              ? calls.filter((c) => c.startsWith('systemctl is-active'))
                  .length === 1
                ? 0
                : 3
              : 0,
          stdout: '',
        };
      },
    });
    await assert.rejects(
      host.capture({
        run: 'fixture',
        at: new Date().toISOString(),
        kind: 'daily',
      }),
    );
    assert.ok(calls.includes('systemctl start crystal-api.service'));
  });
