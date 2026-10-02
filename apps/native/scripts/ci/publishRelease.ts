import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  createReleaseManifest,
  releaseFileNames,
  requireReleaseVersion,
} from '../release/releaseManifest.ts';

async function publishRelease(): Promise<void> {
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
  for (const arch of ['aarch64', 'x86_64'] as const) {
    const metadata: unknown = JSON.parse(
      await readFile(join(directory, `build-${arch}.json`), 'utf8'),
    );
    if (
      !metadata ||
      typeof metadata !== 'object' ||
      !('signed' in metadata) ||
      metadata.signed !== true ||
      !('version' in metadata) ||
      metadata.version !== version ||
      !('architecture' in metadata) ||
      metadata.architecture !== arch ||
      !('commit' in metadata) ||
      metadata.commit !== commit
    )
      throw new Error(`Signed build metadata is invalid for ${arch}`);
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
  // The distribution repository starts empty. Initialize only its own public
  // README; never copy a commit, source archive, or history from the private repo.
  if (
    gh([
      'repo',
      'view',
      repository,
      '--json',
      'isEmpty',
      '--jq',
      '.isEmpty',
    ]).trim() === 'true'
  ) {
    gh(
      [
        'api',
        '--method',
        'PUT',
        `repos/${repository}/contents/README.md`,
        '--input',
        '-',
      ],
      JSON.stringify({
        message: 'Initialize Crystal release repository',
        content: Buffer.from(
          '# Crystal releases\n\nOfficial Crystal installers and application updates.\n',
        ).toString('base64'),
      }),
    );
  }
  const body = join(directory, 'release-notes.md');
  await writeFile(
    body,
    `Crystal ${version} for macOS (Apple Silicon and Intel).\n\nSigned and notarized installers.\n`,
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

publishRelease().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
