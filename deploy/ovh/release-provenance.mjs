import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, lstatSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const serverRepo = '.private/crystal-server';
export const provenancePath =
  'packages/render-core/dist/release-provenance.json';
const required = [
  'apps/server/dist/main/api.js',
  'packages/render-core/dist/render_core.js',
  'packages/render-core/dist/render_core.wasm',
  'apps/server/scripts/migrate-resource-catalog.ts',
];
// Build outputs are required and fingerprinted, but have no tracked source copy in the archive.
const generatedAssets = new Set([
  'apps/server/dist/assets/render-core-capture.js',
]);
const copiedAssets = [
  [
    'apps/server/src/platform/persistence/migrations',
    'apps/server/dist/platform/persistence/migrations',
  ],
  ['apps/server/src/assets', 'apps/server/dist/assets'],
  ['apps/server/prompts/crystal', 'apps/server/dist/prompts/crystal'],
];
function git(root, ...args) {
  // A caller/hook's Git environment must not redirect private or fixture queries.
  const env = { ...process.env };
  for (const key of Object.keys(env))
    if (key.startsWith('GIT_')) delete env[key];
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    env,
  }).trim();
}
export function committedSourcePair(root) {
  for (const repo of [root, join(root, serverRepo)]) {
    if (git(repo, 'status', '--porcelain', '--untracked-files=all'))
      throw new Error(
        'Release requires clean committed public and private source, including untracked inputs',
      );
  }
  const sha = git(root, 'rev-parse', 'HEAD');
  const serverSha = git(join(root, serverRepo), 'rev-parse', 'HEAD');
  const pinned = git(root, 'rev-parse', `HEAD:${serverRepo}`);
  if (serverSha !== pinned)
    throw new Error(
      'Release private source does not match the committed gitlink',
    );
  git(
    join(root, serverRepo),
    'ls-files',
    '--error-unmatch',
    'apps/server/scripts/migrate-resource-catalog.ts',
  );
  return { sha, serverSha };
}
function digest(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
function files(root, directory) {
  const result = [];
  for (const name of readdirSync(join(root, directory)).sort()) {
    const path = `${directory}/${name}`;
    const stat = lstatSync(join(root, path));
    if (stat.isDirectory()) result.push(...files(root, path));
    else if (stat.isFile()) result.push(path);
    else throw new Error(`Release asset must be a regular file: ${path}`);
  }
  return result;
}
export function releaseFiles(root) {
  for (const path of [...required, ...generatedAssets])
    if (
      !lstatSync(join(root, path)).isFile() ||
      !readFileSync(join(root, path)).length
    )
      throw new Error(`Required release artifact missing or empty: ${path}`);
  for (const [source, target] of copiedAssets) {
    const sources = files(root, source).filter(
      (path) => !generatedAssets.has(join(target, relative(source, path))),
    );
    if (!sources.length)
      throw new Error(`Release asset source empty: ${source}`);
    for (const path of sources) {
      const copied = join(root, target, relative(source, path));
      if (digest(join(root, path)) !== digest(copied))
        throw new Error(`Built asset does not match source: ${path}`);
    }
    const targets = files(root, target).filter(
      (path) => !generatedAssets.has(path),
    );
    if (targets.length !== sources.length)
      throw new Error(`Unexpected stale copied assets: ${target}`);
  }
  return [...files(root, 'apps/server/dist'), ...required.slice(1)]
    .sort()
    .map((path) => ({ path, sha256: digest(join(root, path)) }));
}
export function verifyRelease(root, manifest, pair) {
  if (
    manifest.schema !== 1 ||
    manifest.installerContract !== 2 ||
    !/^[a-f0-9]{40}$/.test(manifest.sha) ||
    !/^[a-f0-9]{40}$/.test(manifest.serverSha) ||
    (pair &&
      (manifest.sha !== pair.sha || manifest.serverSha !== pair.serverSha))
  )
    throw new Error(
      'Release provenance source pair or installer contract mismatch',
    );
  if (JSON.stringify(manifest.files) !== JSON.stringify(releaseFiles(root)))
    throw new Error(
      'Release artifacts are stale, incomplete or differ from controlled-build provenance',
    );
}
export function verifyCheckout(root) {
  const pair = committedSourcePair(root);
  verifyRelease(
    root,
    JSON.parse(readFileSync(join(root, provenancePath), 'utf8')),
    pair,
  );
  return pair;
}
if (
  process.argv[1] &&
  realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
) {
  try {
    const root = process.argv[3] ?? process.cwd();
    if (process.argv[2] === 'checkout') verifyCheckout(root);
    else if (process.argv[2] === 'archive') {
      const manifest = JSON.parse(
        readFileSync(join(root, 'RELEASE_PROVENANCE.json'), 'utf8'),
      );
      const release = readFileSync(join(root, 'RELEASE'), 'utf8');
      const value = (name) =>
        release
          .split('\n')
          .find((line) => line.startsWith(`${name}=`))
          ?.slice(name.length + 1);
      verifyRelease(root, manifest, {
        sha: value('sha'),
        serverSha: value('server_sha'),
      });
    } else throw new Error('Use checkout or archive verification');
  } catch (error) {
    process.stderr.write(`Release verification refused: ${error.message}\n`);
    process.exitCode = 1;
  }
}
