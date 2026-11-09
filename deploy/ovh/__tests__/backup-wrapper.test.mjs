import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
const enabled = process.platform === 'linux' && process.getuid() === 0;
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'crystal-backup-wrapper-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['etc', 'lib', 'locks']) mkdirSync(join(root, dir));
  const events = join(root, 'events');
  writeFileSync(events, '');
  writeFileSync(join(root, 'etc/key'), 'synthetic', { mode: 0o600 });
  writeFileSync(
    join(root, 'etc/backup.env'),
    `RESTIC_REPOSITORY=${root}/repo\nRESTIC_PASSWORD_FILE=${root}/etc/key\n`,
    { mode: 0o600 },
  );
  let wrapper = readFileSync(new URL('../backup.sh', import.meta.url), 'utf8');
  wrapper = wrapper
    .replaceAll('/run/lock', join(root, 'locks'))
    .replaceAll('/etc/crystal', join(root, 'etc'))
    .replaceAll('/usr/local/lib/crystal-backup', join(root, 'lib'));
  const path = join(root, 'backup.sh');
  writeFileSync(path, wrapper);
  writeFileSync(
    join(root, 'lib/cli.mjs'),
    `import {appendFileSync} from 'node:fs'; import {setTimeout} from 'node:timers/promises';
const mode=process.argv[2]; const log=${JSON.stringify(events)};
appendFileSync(log, mode+' start\\n');
if(['daily','predeploy'].includes(mode)) { await setTimeout(350); appendFileSync(log, mode+' end\\n'); }
`,
  );
  const start = (args) => {
    const child = spawn('bash', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (bytes) => (stderr += bytes));
    t.after(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
    });
    const done = new Promise((resolve) =>
      child.on('close', (code) => resolve({ code, stderr })),
    );
    return { child, done };
  };
  async function waitFor(value) {
    const until = Date.now() + 5000;
    while (!readFileSync(events, 'utf8').includes(value)) {
      if (Date.now() > until) throw Error('Wrapper did not reach test barrier');
      await delay(10);
    }
  }
  return { root, path, events, start, waitFor };
}
test(
  'Linux flock excludes daily until deploy backup AND release switch finish',
  { skip: !enabled, timeout: 10000 },
  async (t) => {
    const h = fixture(t);
    const deploy = h.start([
      '-c',
      'exec 9>"$1"; flock 9; bash "$2" predeploy --deploy-lock-held; echo deploy-end >>"$3"',
      'fixture',
      join(h.root, 'locks/crystal-deploy.lock'),
      h.path,
      h.events,
    ]);
    await h.waitFor('predeploy start');
    const daily = h.start([h.path, 'daily']);
    for (const operation of [deploy, daily]) {
      const result = await operation.done;
      assert.equal(result.code, 0, result.stderr);
    }
    const events = readFileSync(h.events, 'utf8');
    assert.ok(events.indexOf('deploy-end') < events.indexOf('daily start'));
    writeFileSync(h.events, '');
    assert.equal(spawnSync('bash', [h.path, 'status']).status, 0);
    assert.ok(!readFileSync(h.events, 'utf8').includes('recover'));
  },
);
test(
  'Linux wrapper recovers after termination and releases locks',
  { skip: !enabled, timeout: 10000 },
  async (t) => {
    const h = fixture(t);
    const running = h.start([h.path, 'daily']);
    await h.waitFor('daily start');
    running.child.kill('SIGTERM');
    const cancelled = await running.done;
    assert.equal(cancelled.code, 143, cancelled.stderr);
    assert.ok(readFileSync(h.events, 'utf8').includes('recover start'));
    const retry = await h.start([h.path, 'daily']).done;
    assert.equal(retry.code, 0, retry.stderr);
  },
);
