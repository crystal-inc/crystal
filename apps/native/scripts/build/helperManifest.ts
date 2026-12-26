import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sha256, type NodeArch } from './nodeRuntime.ts';

export interface HelperManifest {
  /** Older macOS resources have no platform tag. */
  readonly targetPlatform?: 'darwin' | 'win32' | 'linux';
  readonly protocolVersion: 1;
  readonly targetArch: NodeArch;
  readonly assets: Readonly<Record<string, string>>;
}

/** Compile the digest of the bytes we wrote into the host. A manifest stored
 * beside the scripts cannot establish their integrity on its own. */
export async function writeHelperManifest(
  destination: string,
  manifest: HelperManifest,
) {
  const encoded = JSON.stringify(manifest, null, 2);
  await writeFile(join(destination, 'manifest.json'), encoded, { flag: 'wx' });
  return { manifest, digest: sha256(encoded) };
}
