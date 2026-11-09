import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  statfsSync,
} from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { command as execute } from './command.mjs';
import {
  readJson,
  writeJson,
  removeState,
  treeBytes,
  canonicalPath,
  existingAncestor,
  validateTrustedAncestors,
} from './filesystem.mjs';
import { MANAGED_TAG, managedSnapshots } from './retention.mjs';
const contains = (parent, child) =>
  child === parent || child.startsWith(parent + '/');
async function healthy() {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch('http://127.0.0.1:3001/health/deployment', {
        signal: AbortSignal.timeout(3000),
      });
      const body = await response.json();
      if (
        response.ok &&
        body.writeReady === true &&
        typeof body.teamsCatalogV2 === 'boolean'
      )
        return;
    } catch {
      /* Wait only for the existing bounded readiness contract. */
    }
    await delay(1000);
  }
  throw Error('API did not recover readiness after backup export');
}
export function createHost({
  stateDir,
  repository,
  releaseDir,
  minFreeBytes = 5 * 1024 ** 3,
  freeBytes = (path) => {
    const fs = statfsSync(existingAncestor(path));
    return Number(fs.bavail) * Number(fs.bsize);
  },
  command = execute,
  health = healthy,
  signal,
  now = () => new Date(),
}) {
  if (!isAbsolute(repository) || !isAbsolute(stateDir))
    throw Error('Backup paths must be absolute');
  repository = canonicalPath(repository);
  stateDir = canonicalPath(stateDir);
  if (
    resolve(stateDir) === '/' ||
    !isAbsolute(repository) ||
    !isAbsolute(stateDir) ||
    resolve(repository) === '/' ||
    contains(resolve(repository), resolve(stateDir)) ||
    contains(resolve(stateDir), resolve(repository)) ||
    !Number.isSafeInteger(minFreeBytes) ||
    minFreeBytes < 0
  )
    throw Error(
      'Backup requires separate absolute local repository and state paths',
    );
  function validateOwnedDirectory(path) {
    if (!existsSync(path)) return;
    const stat = lstatSync(path);
    if (
      !stat.isDirectory() ||
      stat.isSymbolicLink() ||
      (stat.mode & 0o022) !== 0 ||
      stat.uid !== process.getuid()
    )
      throw Error(
        'Backup-owned directories must belong to the caller and deny group/other writes',
      );
  }
  validateTrustedAncestors(stateDir);
  validateTrustedAncestors(repository);
  validateOwnedDirectory(stateDir);
  validateOwnedDirectory(repository);
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  validateOwnedDirectory(stateDir);
  if (statSync(stateDir).dev !== statSync(existingAncestor(repository)).dev)
    throw Error('Local repository and staging must use the same filesystem');
  const guardDisk = () => {
    if (freeBytes(stateDir) < minFreeBytes)
      throw Error('Disk reserve reached; cancelling backup writer');
  };
  const stage = join(stateDir, 'staging'),
    journal = join(stateDir, 'journal.json'),
    paused = join(stateDir, 'paused.json');
  const compose = [
    'compose',
    '--env-file',
    '/etc/crystal/compose.env',
    '-f',
    join(releaseDir, 'deploy/ovh/compose.yaml'),
  ];
  async function checked(program, args, options) {
    const { recovery = false, diskGuard = false, ...settings } = options ?? {};
    const result = await command(program, args, {
      ...settings,
      signal: recovery ? undefined : signal,
      guard: diskGuard ? guardDisk : undefined,
    });
    if (result.code !== 0)
      throw Error(
        `${program} ${args[0]} failed (exit ${result.code}); see backup status`,
      );
    return result.stdout;
  }
  const restic = (args) =>
    checked('restic', [args[0], '--repo', repository, ...args.slice(1)], {
      timeout: 15 * 60 * 1000,
      env: { ...process.env, TZ: 'UTC' },
      diskGuard: ['backup', 'prune', 'init', 'tag'].includes(args[0]),
    });
  const host = {
    now,
    readJournal: () => readJson(journal),
    writeJournal: (value) => writeJson(journal, value),
    clearJournal: async () => removeState(journal),
    async list() {
      return JSON.parse(await restic(['snapshots', '--json']));
    },
    async initialize() {
      mkdirSync(repository, { recursive: true, mode: 0o700 });
      validateOwnedDirectory(repository);
      validateTrustedAncestors(repository);
      if (readdirSync(repository).length === 0)
        await restic(['init', '--repository-version', '2']);
      await host.list(); // Never init over unknown contents or an incorrect password.
    },
    async reserve(payloadBytes = 0) {
      const available = freeBytes(stateDir);
      // Export uses the previous payload estimate; before writing the snapshot
      // also reserve room for a full candidate and conservative prune workspace.
      const previous =
        readJson(join(stateDir, 'last-success.json'))?.bytes ?? 0;
      const needed =
        minFreeBytes +
        (payloadBytes ? payloadBytes + treeBytes(repository) : previous);
      if (available < needed)
        throw Error(
          'Insufficient backup workspace; preserving existing copies',
        );
    },
    async recover() {
      const marker = readJson(paused);
      if (!marker) return;
      if (
        typeof marker.resumeApi !== 'boolean' ||
        !/^crystal-backup-[a-zA-Z0-9-]+$/.test(marker.container)
      )
        throw Error('Invalid API recovery marker; manual recovery required');
      let cleanupError;
      try {
        const containers = await checked(
          'docker',
          [
            'ps',
            '-a',
            '--filter',
            `name=^/${marker.container}$`,
            '--format',
            '{{.Names}}',
          ],
          { recovery: true },
        );
        if (containers.trim())
          await checked('docker', ['rm', '-f', marker.container], {
            recovery: true,
          });
      } catch (error) {
        cleanupError = error;
      }
      // A Docker control-plane error must not skip restoring the API state.
      if (marker.resumeApi) {
        await checked('systemctl', ['start', 'crystal-api.service'], {
          recovery: true,
        });
        await health();
      }
      if (cleanupError) throw cleanupError;
      removeState(paused);
    },
    async capture(run) {
      rmSync(stage, { recursive: true, force: true });
      mkdirSync(join(stage, 'objects'), { recursive: true, mode: 0o700 });
      const activity = await command('systemctl', [
        'is-active',
        '--quiet',
        'crystal-api.service',
      ]);
      if (![0, 3].includes(activity.code))
        throw Error('Cannot determine API running state');
      const marker = {
        resumeApi: activity.code === 0,
        container: `crystal-backup-${run.run}`,
      };
      writeJson(paused, marker);
      try {
        if (marker.resumeApi) {
          await checked('systemctl', ['stop', 'crystal-api.service']);
          const stopped = await command('systemctl', [
            'is-active',
            '--quiet',
            'crystal-api.service',
          ]);
          if (stopped.code !== 3)
            throw Error(
              'API was not fully stopped; refusing incoherent export',
            );
        }
        const dump = join(stage, 'postgres.dump');
        await checked(
          'docker',
          [
            ...compose,
            'exec',
            '-T',
            'postgres',
            'pg_dump',
            '-U',
            'crystal',
            '-d',
            'crystal',
            '-Fc',
          ],
          { outputFile: dump, diskGuard: true },
        );
        if (statSync(dump).size === 0) throw Error('Empty PostgreSQL dump');
        await checked(
          'docker',
          [...compose, 'exec', '-T', 'postgres', 'pg_restore', '--list'],
          { inputFile: dump },
        );
        await checked(
          'docker',
          [
            ...compose,
            'run',
            '--name',
            marker.container,
            '--no-deps',
            '-v',
            `${join(stage, 'objects')}:/export`,
            'object-backup',
            'sync',
            '--metadata',
            'garage:crystal-data',
            '/export',
          ],
          { diskGuard: true },
        );
        writeJson(join(stage, 'manifest.json'), {
          version: 1,
          capturedAt: run.at,
          kind: run.kind,
          release: releaseDir,
        });
      } finally {
        await host.recover();
      }
      return { bytes: treeBytes(stage) };
    },
    async save(run) {
      await restic([
        'backup',
        stage,
        '--json',
        '--time',
        new Date(run.at).toISOString().slice(0, 19).replace('T', ' '),
        '--group-by',
        'host',
        '--tag',
        MANAGED_TAG,
        '--tag',
        `kind:${run.kind}`,
        '--tag',
        'state:pending',
        '--tag',
        `run:${run.run}`,
      ]);
    },
    async verify() {
      await restic(['check', '--read-data']);
    },
    async promote(run) {
      const pending = managedSnapshots(await host.list(), now()).filter(
        (s) =>
          s.tags.includes(`run:${run}`) && s.tags.includes('state:pending'),
      );
      if (pending.length !== 1)
        throw Error('Backup did not produce exactly one pending snapshot');
      await restic([
        'tag',
        '--remove',
        'state:pending',
        '--add',
        'state:healthy',
        pending[0].id,
      ]);
      const healthy = managedSnapshots(await host.list(), now()).filter(
        (s) =>
          s.tags.includes(`run:${run}`) && s.tags.includes('state:healthy'),
      );
      if (healthy.length !== 1) throw Error('Cannot confirm promoted snapshot');
      return healthy[0].id;
    },
    async forget(ids) {
      if (!ids.length || ids.some((id) => !/^[a-f0-9]{64}$/.test(id)))
        throw Error('Invalid snapshot deletion set');
      await restic(['forget', ...ids]);
    },
    async prune() {
      await restic(['prune']);
    },
    async complete(receipt) {
      writeJson(join(stateDir, 'last-success.json'), {
        ...receipt,
        completedAt: now().toISOString(),
      });
      removeState(journal);
      removeState(join(stateDir, 'last-failure.json'));
    },
    async cleanup() {
      rmSync(stage, { recursive: true, force: true });
    },
    failure() {
      writeJson(join(stateDir, 'last-failure.json'), {
        at: now().toISOString(),
        message:
          'Backup failed; inspect the service journal and recovery state',
      });
    },
    status() {
      return {
        lastSuccess: readJson(join(stateDir, 'last-success.json')),
        lastFailure: readJson(join(stateDir, 'last-failure.json')),
        pending: readJson(journal),
        apiRecoveryPending: existsSync(paused),
        repositoryBytes: treeBytes(repository),
      };
    },
  };
  return host;
}
