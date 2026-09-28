import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export async function refreshLocalAiManifest(appBundle: string): Promise<void> {
  const root = join(appBundle, 'Contents', 'Resources', 'local-ai');
  const manifestPath = join(root, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
    assets?: Record<string, string>;
  };
  if (!manifest.assets || !manifest.assets['bin/node'])
    throw new Error('LOCAL_AI_ARTIFACT_INVALID');
  manifest.assets['bin/node'] = `sha256:${createHash('sha256')
    .update(await readFile(join(root, 'bin', 'node')))
    .digest('hex')}`;
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(import.meta.filename)
) {
  if (process.argv.length !== 3)
    throw new Error('LOCAL_AI_APP_BUNDLE_REQUIRED');
  await refreshLocalAiManifest(process.argv[2]!);
}
