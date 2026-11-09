import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  cpSync,
  symlinkSync,
  rmSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fixture, run } from './fixture.mjs';
const source = new URL('../crystal-deploy.sh', import.meta.url).pathname;
test('host exposes contract version before touching root or services', () => {
  const result = spawnSync('bash', [source, '--contract-version'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), '2');
});
function host(
  t,
  {
    mode = 'true',
    ready = true,
    runtimeMode = mode,
    legacy = false,
    backupFails = false,
    drift = false,
    missingSql = false,
    staleApi = false,
    backupReceipt = 'valid',
    firstDeploy = false,
    preexistingData = false,
  } = {},
) {
  const f = fixture(t);
  assert.equal(f.build().status, 0);
  const packed = f.pack();
  assert.equal(packed.status, 0, packed.stderr);
  const root = mkdtempSync(join(tmpdir(), 'crystal-host-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const opt = join(root, 'opt'),
    etc = join(root, 'etc'),
    incoming = join(root, 'incoming');
  for (const p of [opt, etc, incoming]) mkdirSync(p);
  const old = '1'.repeat(40),
    sha = f.git(f.root, ['rev-parse', 'HEAD']);
  const oldDir = join(opt, 'releases', old);
  mkdirSync(oldDir, { recursive: true });
  cpSync(join(f.root, 'deploy'), join(oldDir, 'deploy'), { recursive: true });
  mkdirSync(join(oldDir, 'apps/server/dist/main'), { recursive: true });
  writeFileSync(join(oldDir, 'apps/server/dist/main/api.js'), 'old');
  const oldPw = join(oldDir, 'apps/server/node_modules/.bin');
  mkdirSync(oldPw, { recursive: true });
  writeFileSync(join(oldPw, 'playwright'), '#!/bin/sh\nexit 0\n', {
    mode: 0o755,
  });
  if (legacy) rmSync(join(oldDir, 'deploy/ovh/deployment-health.mjs'));
  if (!firstDeploy) symlinkSync(oldDir, join(opt, 'current'));
  writeFileSync(join(etc, 'api.env'), `TEAMS_CATALOG_V2=${mode}\n`);
  writeFileSync(
    join(etc, 'compose.env'),
    'S3_APP_ACCESS_KEY_ID=GKfixture\nS3_APP_SECRET_ACCESS_KEY=fixture-secret\n',
  );
  const logfile = join(root, 'events');
  const tool = (name, body) =>
    writeFileSync(join(bin, name), `#!/bin/bash\nset -eu\n${body}\n`, {
      mode: 0o755,
    });
  // Boundary stubs: all host commands are local files, no network/system service exists.
  tool('id', 'echo 0');
  tool('flock', 'exit 0');
  tool('chown', 'exit 0');
  tool('journalctl', 'exit 0');
  tool(
    'docker',
    `case "\$*" in
 *'SELECT count('* ) echo ${preexistingData ? 5 : 0};;
 *'/garage layout show') echo 'Current cluster layout version: 1';;
 *'/garage key info --show-secret'*) echo 'Secret key: fixture-secret';;
esac`,
  );
  tool('sleep', 'exit 0');
  tool('pnpm', 'exit 0');
  tool('corepack', 'exit 0');
  tool(
    'systemctl',
    `echo "systemctl $*" >> '${logfile}'
${backupFails ? 'if [ "$1 $2" = "start crystal-backup.service" ]; then exit 1; fi' : ''}`,
  );
  tool('restic', 'echo fixture-snapshot');
  tool(
    'crystal-backup',
    `if [ "\$1" = --contract-version ]; then echo 1; exit 0; fi
echo "backup $*" >> '${logfile}'
${backupFails ? 'exit 1' : ''}
${
  backupReceipt === 'invalid'
    ? 'echo invalid'
    : `kind=predeploy; if [ \"\$1\" = bootstrap ]; then kind=daily; fi
printf '{"kind":"%s","at":"%s","snapshotId":"${'a'.repeat(64)}"}\\n' \"\$kind\" \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"`
}`,
  );

  writeFileSync(join(etc, 'backup.env'), '# fixture');
  tool(
    'mv',
    `if [ "\$1" = -T ]; then exec '${process.execPath}' --input-type=module -e 'import {renameSync} from "node:fs"; renameSync(process.argv[1],process.argv[2])' "\$2" "\$3"; fi\nexec /bin/mv "\$@"`,
  );
  tool(
    'install',
    `while [ "\$#" -gt 0 ]; do case "\$1" in -d) shift;; -o|-g|-m) shift 2;; *) mkdir -p "\$1"; shift;; esac; done`,
  );
  tool(
    'runuser',
    `shift 3
exec "\$@"`,
  );
  const node = process.execPath;
  tool(
    'node',
    `if [ "\${1:-}" = --import ]; then exit 0; fi
if [[ "\${1:-}" = */check-config.mjs ]]; then echo config-check >> '${logfile}'; exit 0; fi
exec '${node}' "\$@"`,
  );
  tool(
    'curl',
    `if [[ "\$*" = *'/health/deployment'* ]]; then
 current=$(basename "$(readlink '${opt}/current')")
 if [ "\$current" = '${old}' ]; then ${legacy ? 'exit 22' : `echo '{"writeReady":true,"teamsCatalogV2":${mode}}'`}; else echo '{"writeReady":${ready},"teamsCatalogV2":${runtimeMode}}'; fi
else exit 0; fi`,
  );
  let script = readFileSync(source, 'utf8')
    .replace(
      'export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
      `export PATH='${bin}':/usr/bin:/bin`,
    )
    .replaceAll('/opt/crystal', opt)
    .replaceAll('/var/lib/crystal-deploy/incoming', incoming)
    .replaceAll('/etc/crystal', etc)
    .replaceAll('/run/lock/crystal-deploy.lock', join(root, 'lock'))
    .replaceAll('/usr/local/sbin/crystal-deploy', join(root, 'installer'))
    .replaceAll('/usr/local/sbin/crystal-backup', join(bin, 'crystal-backup'));
  writeFileSync(join(root, 'installer'), script);
  cpSync(join(root, 'installer'), join(oldDir, 'deploy/ovh/crystal-deploy.sh'));
  const unpack = join(root, 'unpack');
  mkdirSync(unpack);
  assert.equal(
    run(root, 'tar', ['-xzf', packed.stdout.trim(), '-C', unpack]).status,
    0,
  );
  cpSync(join(root, 'installer'), join(unpack, 'deploy/ovh/crystal-deploy.sh'));
  if (missingSql)
    rmSync(
      join(
        unpack,
        'apps/server/dist/platform/persistence/migrations/067_trash.sql',
      ),
    );
  if (staleApi)
    writeFileSync(join(unpack, 'apps/server/dist/main/api.js'), 'stale');
  if (drift)
    writeFileSync(
      join(unpack, 'deploy/ovh/crystal-deploy.sh'),
      'old installer',
    );
  const pw = join(unpack, 'apps/server/node_modules/.bin');
  mkdirSync(pw, { recursive: true });
  writeFileSync(join(pw, 'playwright'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  assert.equal(
    run(root, 'tar', [
      '-czf',
      join(incoming, sha + '.tar.gz'),
      '-C',
      unpack,
      '.',
    ]).status,
    0,
  );
  return {
    root,
    opt,
    old,
    sha,
    logfile,
    execute: (args = [sha]) =>
      spawnSync('bash', [join(root, 'installer'), ...args], {
        encoding: 'utf8',
        env: { ...process.env, CRYSTAL_DEPLOY_HEALTH_TIMEOUT: '1' },
      }),
  };
}
for (const mode of ['true', 'false'])
  test(`installer confirms readiness and explicit ${mode} after backup`, (t) => {
    const h = host(t, { mode });
    const result = h.execute();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      run(h.root, 'readlink', [join(h.opt, 'current')]).stdout.trim(),
      join(h.opt, 'releases', h.sha),
    );
    assert.equal(
      readFileSync(join(h.opt, 'previous-release'), 'utf8').trim(),
      h.old,
    );
    assert.equal(
      readFileSync(h.logfile, 'utf8').includes(
        'backup predeploy --deploy-lock-held',
      ),
      true,
    );
    assert.equal(
      readFileSync(h.logfile, 'utf8').includes('systemctl restart crystal-api'),
      true,
    );
    assert.equal(
      existsSync(join(h.root, 'incoming', h.sha + '.tar.gz')),
      false,
    );
  });
for (const config of [
  { ready: false },
  { runtimeMode: 'false' },
  { legacy: true, ready: false },
])
  test(`installer refuses unready/mismatched release and restores old code ${JSON.stringify(config)}`, (t) => {
    const h = host(t, config);
    const result = h.execute();
    assert.notEqual(result.status, 0);
    assert.equal(
      readFileSync(h.logfile, 'utf8').match(/systemctl restart crystal-api/g)
        ?.length,
      2,
    );
    assert.equal(existsSync(join(h.opt, 'previous-release')), false);
    assert.equal(
      run(h.root, 'readlink', [join(h.opt, 'current')]).stdout.trim(),
      join(h.opt, 'releases', h.old),
    );
    if (config.legacy) assert.match(result.stderr, /legacy|unverified/i);
  });
test('backup failure prevents activation', (t) => {
  const h = host(t, { backupFails: true });
  const result = h.execute();
  assert.notEqual(result.status, 0);
  assert.ok(!readFileSync(h.logfile, 'utf8').includes('restart crystal-api'));
});
test('different installed helper contract refuses archive before backup or switch', (t) => {
  const h = host(t, { drift: true });
  const result = h.execute();
  assert.notEqual(result.status, 0);
  assert.ok(!readFileSync(h.logfile, 'utf8').includes('backup predeploy'));
  assert.ok(!readFileSync(h.logfile, 'utf8').includes('restart crystal-api'));
});
test('manual rollback refuses legacy target without deployment contract', (t) => {
  const h = host(t, { legacy: true });
  writeFileSync(join(h.opt, 'previous-release'), h.old);
  const other = join(h.opt, 'releases', '2'.repeat(40));
  mkdirSync(other);
  rmSync(join(h.opt, 'current'));
  symlinkSync(other, join(h.opt, 'current'));
  const result = h.execute(['--rollback']);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /contract|compatible/);
  assert.ok(!existsSync(h.logfile));
});

test('manual rollback revalidates a contract-2 target and preserves configured false mode', (t) => {
  const h = host(t, { mode: 'false' });
  assert.equal(h.execute().status, 0);
  rmSync(join(h.opt, 'current'));
  symlinkSync(join(h.opt, 'releases', h.old), join(h.opt, 'current'));
  writeFileSync(join(h.opt, 'previous-release'), h.sha);
  const result = h.execute(['--rollback']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    run(h.root, 'readlink', [join(h.opt, 'current')]).stdout.trim(),
    join(h.opt, 'releases', h.sha),
  );
  assert.equal(
    readFileSync(join(h.opt, 'previous-release'), 'utf8').trim(),
    h.old,
  );
});

for (const damage of [{ missingSql: true }, { staleApi: true }])
  test(`installer rejects incomplete or stale archive before backup ${JSON.stringify(damage)}`, (t) => {
    const h = host(t, damage);
    const result = h.execute();
    assert.notEqual(result.status, 0);
    const events = readFileSync(h.logfile, 'utf8');
    assert.ok(!events.includes('backup predeploy'));
    assert.ok(!events.includes('restart crystal-api'));
  });
test('workflow host-contract gate rejects an old helper before uploading', (t) => {
  const workflow = readFileSync(
    new URL('../../../.github/workflows/deploy-ovh.yml', import.meta.url),
    'utf8',
  );
  const lines = workflow.split('\n');
  const start = lines.findIndex((line) =>
    line.includes('name: Require upgraded host installer contract'),
  );
  assert.ok(start >= 0);
  let body = [];
  for (
    let i = start + 2;
    i < lines.length && lines[i].startsWith('          ');
    i++
  )
    body.push(lines[i].slice(10));
  const root = mkdtempSync(join(tmpdir(), 'crystal-ssh-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [reply, exit, expected] of [
    ['', 2, 1],
    ['1', 0, 1],
    ['2', 0, 0],
  ]) {
    writeFileSync(
      join(root, 'ssh'),
      `#!/bin/sh\necho '${reply}'\nexit ${exit}\n`,
      { mode: 0o755 },
    );
    const result = spawnSync('bash', ['-c', body.join('\n')], {
      encoding: 'utf8',
      env: {
        ...process.env,
        SSH_CONFIG: 'fixture',
        PATH: root + ':' + process.env.PATH,
      },
    });
    assert.equal(result.status === 0 ? 0 : 1, expected);
  }
});

test('invalid backup receipt prevents activation', (t) => {
  const h = host(t, { backupReceipt: 'invalid' });
  const result = h.execute();
  assert.notEqual(result.status, 0);
  assert.ok(!readFileSync(h.logfile, 'utf8').includes('restart crystal-api'));
});

test('first empty deployment takes bootstrap backup after readiness and enables the timer', (t) => {
  const h = host(t, { firstDeploy: true });
  const result = h.execute();
  assert.equal(result.status, 0, result.stderr);
  const events = readFileSync(h.logfile, 'utf8');
  assert.ok(events.includes('backup bootstrap --deploy-lock-held'));
  assert.ok(
    events.indexOf('restart crystal-api') < events.indexOf('backup bootstrap'),
  );
  assert.ok(events.includes('systemctl enable --now crystal-backup.timer'));
});
test('missing active symlink cannot bypass backup protection for an existing database', (t) => {
  const h = host(t, { firstDeploy: true, preexistingData: true });
  const result = h.execute();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /existing database/);
  assert.equal(existsSync(join(h.opt, 'current')), false);
  assert.ok(!readFileSync(h.logfile, 'utf8').includes('restart crystal-api'));
});
