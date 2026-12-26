import { execFileSync } from 'node:child_process';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { verifiedDownload } from './nodeRuntime.ts';

/** Only pinned registry archives. Extract without running npm, install hooks or
 * a command shell. Archive member names use forward slashes even on Windows. */
export async function stageRegistryPackage(
  destination: string,
  input: {
    root: string;
    archive: string;
    digest: string;
    selection?: { prefix: string; files: readonly string[] };
  },
) {
  const bytes = await verifiedDownload(
    join(destination, '..', 'downloads'),
    `https://registry.npmjs.org/${input.archive}`,
    input.digest,
  );
  const prefix = input.selection?.prefix ?? 'package';
  const members =
    input.selection?.files.map((file) => `${prefix}/${file}`) ?? [];
  await mkdir(input.root, { recursive: true });
  execFileSync(
    'tar',
    ['-xzf', '-', `--strip-components=${prefix.split('/').length}`, ...members],
    { cwd: input.root, input: bytes },
  );
}

/** npm bundled with Node 26.13.1. The official npm distribution includes
 * its dependency tree, LICENSE and third-party notices. When updating this
 * digest, check for links, reserved Windows paths and case collisions. */
export async function stageDesktopNpm(destination: string) {
  const version = '11.20.0';
  const root = join(destination, 'npm');
  await stageRegistryPackage(destination, {
    root,
    archive: `npm/-/npm-${version}.tgz`,
    digest: 'd1a92f40e6c407b84c3a00c3cf978a10b24fd42f153c527e2016cef7bb34a483',
  });
  const metadata = JSON.parse(
    await readFile(join(root, 'package.json'), 'utf8'),
  );
  if (
    metadata.name !== 'npm' ||
    metadata.version !== version ||
    !(await stat(join(root, 'bin', 'npm-cli.js'))).isFile() ||
    !(await stat(join(root, 'LICENSE'))).isFile()
  )
    throw new Error('LOCAL_AI_NPM_INCOMPATIBLE');
}
