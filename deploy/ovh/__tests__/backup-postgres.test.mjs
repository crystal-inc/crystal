import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { command } from '../backups/command.mjs';
import { createHost } from '../backups/host.mjs';

const image = process.env.CRYSTAL_TEST_POSTGRES_BACKUP_IMAGE;
test(
  'real PostgreSQL: recreate referenced roles before restoring data and grants',
  { skip: !image, timeout: 120000 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'crystal-role-backup-'));
    const suffix = randomUUID();
    const source = 'crystal-role-source-' + suffix;
    const target = 'crystal-role-target-' + suffix;
    t.after(async () => {
      await command('docker', ['rm', '-fv', source, target]);
      rmSync(root, { recursive: true, force: true });
    });
    async function run(args, options) {
      const result = await command('docker', args, options);
      assert.equal(result.code, 0, `Docker fixture command failed: ${args[0]}`);
      return result.stdout.trim();
    }
    async function start(name, user, database) {
      await run([
        'run',
        '-d',
        '--name',
        name,
        '--network',
        'none',
        '-e',
        `POSTGRES_USER=${user}`,
        '-e',
        `POSTGRES_DB=${database}`,
        '-e',
        'POSTGRES_HOST_AUTH_METHOD=trust',
        image,
      ]);
      for (let i = 0; i < 100; i++) {
        if (
          (await command('docker', ['exec', name, 'pg_isready', '-U', user]))
            .code === 0
        )
          return;
        await delay(100);
      }
      throw Error('PostgreSQL fixture startup timed out');
    }
    await start(source, 'crystal', 'crystal');
    await start(target, 'crystal', 'restored');
    await run([
      'exec',
      source,
      'psql',
      '-X',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'crystal',
      '-d',
      'crystal',
      '-c',
      "CREATE ROLE crystal_read_only LOGIN PASSWORD 'synthetic-role-test'; CREATE TABLE role_fixture (value text); INSERT INTO role_fixture VALUES ('kept'); GRANT SELECT ON role_fixture TO crystal_read_only;",
    ]);
    const cancellation = new AbortController();
    const host = createHost({
      stateDir: join(root, 'state'),
      repository: join(root, 'repository'),
      releaseDir: root,
      minFreeBytes: 0,
      acquireLease: async () => ({
        signal: cancellation.signal,
        async release() {},
        close() {},
      }),
      command: async (program, args, options) => {
        for (const tool of ['pg_dump', 'pg_dumpall', 'pg_restore']) {
          const index = args.indexOf(tool);
          if (index >= 0)
            return command(
              'docker',
              [
                'exec',
                ...(options.inputFile ? ['-i'] : []),
                source,
                ...args.slice(index),
              ],
              options,
            );
        }
        // This regression covers PostgreSQL only; object capture is exercised separately.
        if (args.includes('sync')) return { code: 0, stdout: '' };
        return command(program, args, options);
      },
    });
    await host.capture({
      run: suffix,
      at: new Date().toISOString(),
      kind: 'daily',
    });
    const dump = join(root, 'state/staging/postgres.dump');
    const roles = join(root, 'state/staging/postgres-roles.sql');
    assert.equal(statSync(roles).mode & 0o777, 0o600);
    const definitions = readFileSync(roles, 'utf8');
    assert.ok(definitions.includes('CREATE ROLE crystal_read_only'));
    assert.ok(
      !definitions.includes('SCRAM-SHA-256') &&
        !definitions.includes('synthetic-role-test'),
    );
    const broken = await command(
      'docker',
      [
        'exec',
        '-i',
        target,
        'pg_restore',
        '-U',
        'crystal',
        '-d',
        'restored',
        '--exit-on-error',
      ],
      { inputFile: dump },
    );
    assert.notEqual(
      broken.code,
      0,
      'the baseline dump cannot restore an unknown grant recipient',
    );
    // Use a distinct bootstrap administrator, avoiding CREATE ROLE collisions.
    await run(['rm', '-fv', target]);
    const admin = 'restore_bootstrap';
    await start(target, admin, 'postgres');
    await run(
      [
        'exec',
        '-i',
        target,
        'psql',
        '-X',
        '-v',
        'ON_ERROR_STOP=1',
        '-U',
        admin,
        '-d',
        'postgres',
      ],
      { inputFile: roles },
    );
    await run([
      'exec',
      target,
      'createdb',
      '-U',
      admin,
      '-O',
      'crystal',
      'restored',
    ]);
    await run(
      [
        'exec',
        '-i',
        target,
        'pg_restore',
        '-U',
        admin,
        '-d',
        'restored',
        '--exit-on-error',
      ],
      { inputFile: dump },
    );
    const permissions = await run([
      'exec',
      target,
      'psql',
      '-X',
      '-At',
      '-U',
      admin,
      '-d',
      'restored',
      '-c',
      "SELECT has_table_privilege('crystal_read_only','role_fixture','SELECT'),has_table_privilege('crystal_read_only','role_fixture','INSERT');",
    ]);
    assert.equal(permissions, 't|f');
    const password = await run([
      'exec',
      target,
      'psql',
      '-X',
      '-At',
      '-U',
      admin,
      '-d',
      'restored',
      '-c',
      "SELECT rolpassword IS NULL FROM pg_authid WHERE rolname='crystal_read_only';",
    ]);
    assert.equal(password, 't');
    const data = await run([
      'exec',
      target,
      'psql',
      '-X',
      '-At',
      '-U',
      admin,
      '-d',
      'restored',
      '-c',
      'SET ROLE crystal_read_only; SELECT value FROM role_fixture;',
    ]);
    assert.ok(data.endsWith('kept'));
    const manifest = JSON.parse(
      readFileSync(join(root, 'state/staging/manifest.json'), 'utf8'),
    );
    assert.equal(manifest.version, 2);
    assert.deepEqual(manifest.postgresRoles, {
      file: 'postgres-roles.sql',
      passwords: false,
    });
  },
);
