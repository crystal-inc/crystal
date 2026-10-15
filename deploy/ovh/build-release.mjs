// The only supported production provenance writer. Run from a committed clean pair.
import { execFileSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  committedSourcePair,
  releaseFiles,
  provenancePath,
} from './release-provenance.mjs';
const root = fileURLToPath(new URL('../..', import.meta.url));
try {
  const pair = committedSourcePair(root);
  rmSync(join(root, provenancePath), { force: true });
  // Remove ignored outputs; a failed build cannot retain a valid earlier manifest.
  rmSync(join(root, 'apps/server/dist'), { recursive: true, force: true });
  // Incremental TypeScript stores this outside dist and can otherwise skip emit.
  rmSync(join(root, 'apps/server/tsconfig.build.tsbuildinfo'), { force: true });
  for (const suffix of ['js', 'wasm'])
    rmSync(join(root, `packages/render-core/dist/render_core.${suffix}`), {
      force: true,
    });
  for (const args of [
    ['--filter', '@repo/render-core', 'ensure:wasm'],
    ['server:build'],
  ])
    execFileSync('pnpm', args, { cwd: root, stdio: 'inherit' });
  const finalPair = committedSourcePair(root);
  if (JSON.stringify(pair) !== JSON.stringify(finalPair))
    throw new Error('Source changed during the release build');
  const manifest = {
    schema: 1,
    installerContract: 2,
    ...pair,
    files: releaseFiles(root),
  };
  writeFileSync(
    join(root, provenancePath),
    JSON.stringify(manifest, null, 2) + '\n',
  );
} catch (error) {
  process.stderr.write(`Controlled release build refused: ${error.message}\n`);
  process.exitCode = 1;
}
