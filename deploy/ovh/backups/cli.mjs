import { realpathSync } from 'node:fs';
import { createHost } from './host.mjs';
import { runBackup } from './runner.mjs';
import { selectRetention } from './retention.mjs';
const [mode, release = '/opt/crystal/current'] = process.argv.slice(2);
const cancellation = new AbortController();
process.once('SIGTERM', () => cancellation.abort());
process.once('SIGINT', () => cancellation.abort());
let host;
try {
  if (
    ![
      'daily',
      'bootstrap',
      'predeploy',
      'initialize',
      'recover',
      'status',
      'plan',
    ].includes(mode)
  )
    throw Error('Unknown backup command');
  host = createHost({
    signal: cancellation.signal,
    stateDir: process.env.BACKUP_STATE_DIR ?? '/var/lib/crystal-backup',
    controlSocket:
      process.env.BACKUP_CONTROL_SOCKET ?? '/var/lib/crystal/backup.sock',
    repository: process.env.RESTIC_REPOSITORY,
    releaseDir: ['status', 'recover', 'initialize', 'plan'].includes(mode)
      ? release
      : realpathSync(release),
    minFreeBytes: Number(process.env.BACKUP_MIN_FREE_BYTES ?? 5 * 1024 ** 3),
  });
  if (mode === 'initialize') await host.initialize();
  else if (mode === 'recover') {
    await host.recover();
    await host.cleanup();
  } else if (mode === 'status')
    process.stdout.write(JSON.stringify(host.status()) + '\n');
  else if (mode === 'plan') {
    const result = selectRetention(await host.list(), { now: host.now() });
    process.stdout.write(
      JSON.stringify({
        keep: result.keep.map((s) => s.id),
        forget: result.forget.map((s) => s.id),
        dryRun: true,
      }) + '\n',
    );
  } else
    process.stdout.write(
      JSON.stringify(
        await runBackup(mode === 'bootstrap' ? 'daily' : mode, host, {
          force: mode === 'bootstrap',
        }),
      ) + '\n',
    );
} catch (error) {
  try {
    host?.failure();
  } catch {
    /* Preserve the original failure. */
  }
  process.stderr.write(`Crystal backup failed: ${error.message}\n`);
  process.exitCode = 1;
}
