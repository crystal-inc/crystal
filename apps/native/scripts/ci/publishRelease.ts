import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  createReleaseManifest,
  releaseFileNames,
  requireReleaseVersion,
  macosArchitectures,
  requireUpdaterBuild,
} from '../release/releaseManifest.ts';

export async function publishRelease(): Promise<void> {
  const version = requireReleaseVersion(
    process.env.CRYSTAL_RELEASE_VERSION ?? '',
  );
  const directory = resolve(process.env.CRYSTAL_RELEASE_OUTPUT ?? '');
  const repository = process.env.CRYSTAL_RELEASE_REPOSITORY ?? '';
  const commit = process.env.CRYSTAL_SOURCE_SHA ?? '';
  if (!/^[a-f0-9]{40}$/u.test(commit))
    throw new Error('Expected application source commit is missing');
  if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/u.test(repository))
    throw new Error('Invalid release repository');
  if (!process.env.CRYSTAL_RELEASE_OUTPUT || !process.env.GH_TOKEN)
    throw new Error('Release publishing configuration is incomplete');
  const files: string[] = [];
  for (const arch of macosArchitectures) {
    const metadata: unknown = JSON.parse(
      await readFile(join(directory, `build-${arch}.json`), 'utf8'),
    );
    requireUpdaterBuild(metadata, { version, architecture: arch, commit });
    const { installer, updater } = releaseFileNames(version, arch);
    files.push(installer, updater, `${updater}.sig`);
  }
  await createReleaseManifest(directory, version, {
    kind: 'static-http',
    baseUrl: `https://github.com/${repository}/releases/download/v${version}`,
  });
  files.push('latest.json');
  const hashes = await Promise.all(
    files.map(
      async (name) =>
        `${createHash('sha256')
          .update(await readFile(join(directory, name)))
          .digest('hex')}  ${name}`,
    ),
  );
  await writeFile(join(directory, 'SHA256SUMS'), `${hashes.join('\n')}\n`);
  files.push('SHA256SUMS');
  const gh = (args: readonly string[], input?: string): string =>
    execFileSync('gh', args, {
      encoding: 'utf8',
      input,
      stdio: ['pipe', 'pipe', 'inherit'],
    });
  const body = join(directory, 'release-notes.md');
  await writeFile(
    body,
    `Crystal ${version} for macOS (Apple Silicon and Intel).\n\nAuthenticated application updates.\n`,
  );
  // No --clobber: a version identifies one immutable set of release artifacts.
  process.stdout.write(
    gh([
      'release',
      'create',
      `v${version}`,
      '--repo',
      repository,
      '--draft',
      '--title',
      `Crystal ${version}`,
      '--notes-file',
      body,
      ...files.map((name) => join(directory, name)),
    ]),
  );
}
