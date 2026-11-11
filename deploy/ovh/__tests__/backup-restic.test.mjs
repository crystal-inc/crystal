import test from 'node:test';
import assert from 'node:assert/strict';
import {
  realpathSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { command } from '../backups/command.mjs';
import { createHost } from '../backups/host.mjs';
import { runBackup } from '../backups/runner.mjs';
const binary = process.env.CRYSTAL_TEST_RESTIC_BIN;
test(
  'real restic: initialize, replace predeploy, expire old date, check and restore synthetic data',
  { skip: !binary, timeout: 180000 },
  async (t) => {
    const root = realpathSync(
      mkdtempSync(join(tmpdir(), 'crystal-restic-smoke-')),
    );
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const env = {
      TZ: 'UTC',
      PATH: process.env.PATH,
      RESTIC_PASSWORD: 'synthetic-integration-test-only',
    };
    const run = (program, args, options) =>
      command(program === 'restic' ? binary : program, args, {
        ...options,
        env,
      });
    let clock = new Date('2026-11-01T12:00:00Z');
    const host = createHost({
      repository: join(root, 'repo'),
      stateDir: join(root, 'state'),
      releaseDir: root,
      minFreeBytes: 0,
      command: run,
      now: () => new Date(clock),
    });
    const stage = join(root, 'state/staging');
    let content = 'first';
    host.capture = async () => {
      mkdirSync(join(stage, 'objects'), { recursive: true });
      writeFileSync(
        join(stage, 'postgres.dump'),
        `synthetic database ${content}`,
      );
      writeFileSync(
        join(stage, 'postgres-roles.sql'),
        'CREATE ROLE crystal_read_only;\n',
      );
      writeFileSync(
        join(stage, 'objects/fixture'),
        `synthetic object ${content}`,
      );
      return { bytes: 100 };
    };
    await host.initialize();
    const expired = await runBackup('daily', host);
    clock = new Date('2026-11-09T12:00:00Z');
    await runBackup('daily', host);
    const replaced = await runBackup('predeploy', host);
    content = 'latest';
    clock = new Date('2026-11-09T12:01:00Z');
    const latest = await runBackup('predeploy', host);
    const snapshots = await host.list();
    assert.equal(snapshots.length, 2);
    assert.ok(
      !snapshots.some((s) =>
        [expired.snapshotId, replaced.snapshotId].includes(s.id),
      ),
    );
    const target = join(root, 'restore');
    const restored = await run('restic', [
      'restore',
      latest.snapshotId,
      '--repo',
      join(root, 'repo'),
      '--target',
      target,
      '--verify',
    ]);
    assert.equal(restored.code, 0);
    assert.equal(
      readFileSync(join(target, stage.slice(1), 'postgres.dump'), 'utf8'),
      'synthetic database latest',
    );
    assert.equal(
      readFileSync(join(target, stage.slice(1), 'objects/fixture'), 'utf8'),
      'synthetic object latest',
    );
    assert.equal(
      readFileSync(join(target, stage.slice(1), 'postgres-roles.sql'), 'utf8'),
      'CREATE ROLE crystal_read_only;\n',
    );
    assert.equal(host.readJournal(), null);
  },
);
