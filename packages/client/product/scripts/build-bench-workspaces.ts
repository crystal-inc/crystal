/**
 * Builds the bench scene templates the local development server provisions
 * as each account's "Performance" project, and prints their directory.
 *
 *   tsx scripts/build-bench-workspaces.ts --cache <dir>
 *
 * Output is cached under <dir>/<digest> of the scene sources, assets and the
 * document storage code that writes them (engine, workspace, shared), so an
 * ordinary dev start reuses it and a changed scene — or a changed storage
 * format — builds afresh. <dir>/current
 * points at the newest build, and older builds are removed once it does.
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { setIdGenerator } from '@repo/shared';
import { modernBenchResourceBundle } from '../src/features/editor/bench/modern/modernBenchResources';
import {
  BENCH_WORKSPACE_MANIFEST_FILE,
  benchWorkspaceManifest,
} from '../src/features/editor/bench/workspaces/benchWorkspaceManifest';
import { buildBenchWorkspaceTemplate } from '../src/features/editor/bench/workspaces/buildBenchWorkspaceTemplate';
import { BENCH_WORKSPACE_SCENES } from '../src/features/editor/bench/workspaces/benchWorkspaces';

const productRoot = fileURLToPath(new URL('../', import.meta.url));
const benchSources = join(productRoot, 'src/features/editor/bench');
/** The code that turns a scene into document bytes: a change here changes the template. */
const storageSources = [
  '../../engine/src',
  '../../workspace/src',
  '../../shared/src',
  '../../crystal-format/src',
].map((relative) =>
  fileURLToPath(new URL(relative, new URL('../', import.meta.url))),
);
const assets = {
  photo: join(productRoot, 'src/assets/img/sample-profile.jpg'),
  background: join(productRoot, 'src/assets/img/bg.png'),
  font: join(productRoot, 'src/assets/fonts/InterVariable.ttf'),
};

async function sourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) =>
      entry.isDirectory()
        ? sourceFiles(join(dir, entry.name))
        : [join(dir, entry.name)],
    ),
  );
  return nested.flat().sort();
}

async function digest(): Promise<string> {
  const hash = createHash('sha256');
  hash.update(await readFile(fileURLToPath(import.meta.url)));
  // Screens and launchers (.tsx) do not shape a scene's document.
  const sceneSources = (await sourceFiles(benchSources)).filter((file) =>
    file.endsWith('.ts'),
  );
  const storage = (
    await Promise.all(storageSources.map((dir) => sourceFiles(dir)))
  )
    .flat()
    .filter((file) => file.endsWith('.ts'));
  for (const file of [...sceneSources, ...Object.values(assets)]) {
    hash.update(file.slice(productRoot.length));
    hash.update(await readFile(file));
  }
  for (const file of storage) {
    hash.update(file.slice(file.indexOf('/packages/')));
    hash.update(await readFile(file));
  }
  return hash.digest('hex').slice(0, 16);
}

async function exists(path: string): Promise<boolean> {
  return readFile(path).then(
    () => true,
    () => false,
  );
}

/** Point <cache>/current at the build, then drop every other build. */
async function publish(cache: string, name: string): Promise<void> {
  const link = join(cache, 'current');
  const staged = `${link}.${process.pid}`;
  await rm(staged, { force: true });
  await symlink(name, staged);
  await rename(staged, link);
  for (const entry of await readdir(cache)) {
    if (entry !== name && entry !== 'current' && !entry.startsWith('current.'))
      await rm(join(cache, entry), { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const cacheIndex = process.argv.indexOf('--cache');
  const cache = cacheIndex >= 0 ? process.argv[cacheIndex + 1] : undefined;
  if (!cache) throw new Error('Usage: build-bench-workspaces --cache <dir>');
  const name = await digest();
  const target = join(cache, name);
  if (await exists(join(target, BENCH_WORKSPACE_MANIFEST_FILE))) {
    await publish(cache, name);
    process.stdout.write(`${target}\n`);
    return;
  }

  // Node ids must not collide with ones the editor later creates in the same
  // document, so they are random, exactly as in the running app.
  setIdGenerator(() => randomUUID());
  const resources = modernBenchResourceBundle({
    photo: new Uint8Array(await readFile(assets.photo)),
    background: new Uint8Array(await readFile(assets.background)),
    font: new Uint8Array(await readFile(assets.font)),
  });
  const manifest = benchWorkspaceManifest();
  const staging = `${target}.${process.pid}.tmp`;
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  for (const [index, { sceneId }] of BENCH_WORKSPACE_SCENES.entries()) {
    process.stderr.write(`[bench workspaces] building ${sceneId}\n`);
    const template = await buildBenchWorkspaceTemplate(sceneId, resources);
    await writeFile(
      join(staging, manifest.workspaces[index]!.file),
      template.snapshot,
    );
    await writeFile(join(staging, `${sceneId}.crystal`), template.file);
  }
  await writeFile(
    join(staging, BENCH_WORKSPACE_MANIFEST_FILE),
    JSON.stringify(manifest, null, 2),
  );
  await rm(target, { recursive: true, force: true });
  await rename(staging, target);
  await publish(cache, name);
  process.stdout.write(`${target}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`[bench workspaces] ${String(error)}\n`);
  process.exitCode = 1;
});
