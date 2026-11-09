import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync,
  statSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  cpSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const source = new URL('../install-backups.sh', import.meta.url).pathname;
test('installer preserves existing config/key, installs stable paths, and prepares without pausing API', (t) => {
  assert.ok(existsSync(source), 'backup installer must exist');
  const root = mkdtempSync(join(tmpdir(), 'crystal-backup-install-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, 'bin'),
    etc = join(root, 'etc');
  mkdirSync(bin);
  mkdirSync(etc);
  mkdirSync(join(root, 'locks'));
  chmodSync(join(root, 'locks'), 0o1777);
  const key = join(etc, 'restic-password');
  const config = `RESTIC_REPOSITORY=${root}/repo\nRESTIC_PASSWORD_FILE=${key}\nBACKUP_STATE_DIR=${root}/state\n`;
  writeFileSync(join(etc, 'backup.env'), config);
  writeFileSync(key, 'existing-test-password');
  const logfile = join(root, 'events');
  const stub = (name, body) =>
    writeFileSync(join(bin, name), '#!/bin/bash\nset -eu\n' + body + '\n', {
      mode: 0o755,
    });
  stub('restic', 'exit 0');
  stub('docker', 'exit 0');
  stub('id', 'echo 0');
  stub('flock', 'exit 0');
  stub('stat', "echo '0:600'");
  stub('systemctl', `echo "systemctl $*" >> '${logfile}'`);
  stub('node', `echo "node $*" >> '${logfile}'`);
  stub(
    'install',
    `mode=755; args=(); while [ "$#" -gt 0 ]; do case "$1" in -m) mode=$2; shift 2;; -o|-g) shift 2;; *) args+=("$1"); shift;; esac; done
if [ "\${args[0]}" = -d ]; then mkdir -p "\${args[@]:1}"; chmod "$mode" "\${args[@]:1}"; else cp "\${args[@]}"; fi`,
  );
  const tree = join(root, 'source');
  cpSync(new URL('..', import.meta.url).pathname, tree, { recursive: true });
  let text = readFileSync(source, 'utf8').replace(
    'export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    `export PATH='${bin}':/usr/bin:/bin`,
  );
  for (const [from, to] of [
    ['/etc/crystal', etc],
    ['/usr/local/lib/crystal-backup', join(root, 'lib')],
    ['/usr/local/sbin/crystal-backup', join(root, 'sbin/crystal-backup')],
    ['/usr/local/sbin', join(root, 'sbin')],
    ['/etc/systemd/system', join(root, 'units')],
    ['/run/lock', join(root, 'locks')],
  ])
    text = text.replaceAll(from, to);
  writeFileSync(join(tree, 'install-backups.sh'), text);
  for (let i = 0; i < 2; i++) {
    const result = spawnSync('bash', [join(tree, 'install-backups.sh')], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
  }
  assert.equal(readFileSync(join(etc, 'backup.env'), 'utf8'), config);
  assert.equal(readFileSync(key, 'utf8'), 'existing-test-password');
  assert.equal(statSync(join(root, 'locks')).mode & 0o7777, 0o1777);
  assert.ok(existsSync(join(root, 'lib/cli.mjs')));
  assert.ok(existsSync(join(root, 'units/crystal-backup.timer')));
  const events = readFileSync(logfile, 'utf8');
  assert.match(events, /initialize/);
  assert.ok(!events.includes('bootstrap'));
  assert.ok(!events.includes('enable --now'));
  assert.ok(!events.includes('stop crystal-api'));
});
