import { mkdir, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { lock } from 'proper-lockfile';
import { localClientCredential } from './clientConfiguration.js';
import { ensureLocalRelay } from './ensureLocalRelay.js';
import {
  readLocalConfiguration,
  writePrivateJson,
  type LocalConfiguration,
  type ToolCatalog,
} from './localConfiguration.js';

/** Selection and discovery publication are one installation-wide transaction. */
export async function acquireLocalRelay(
  connectionPath: string,
  onDescription: (catalog: ToolCatalog) => Promise<void>,
  options?: { configuration: LocalConfiguration; useSavedOrigin: boolean },
) {
  await mkdir(dirname(connectionPath), { recursive: true, mode: 0o700 });
  const directory = await realpath(dirname(connectionPath));
  const release = await lock(directory, {
    lockfilePath: join(directory, 'relay.lock'),
    retries: { retries: 150, minTimeout: 50, maxTimeout: 100, factor: 1.2 },
  });
  let relay: Awaited<ReturnType<typeof ensureLocalRelay>> | undefined;
  try {
    const saved = options
      ? await readLocalConfiguration(connectionPath).catch(() => undefined)
      : await readLocalConfiguration(connectionPath);
    const requested = options?.configuration ?? saved;
    if (!requested) throw new Error('MCP_CONNECTION_MISSING');
    const config = {
      ...requested,
      origin: options?.useSavedOrigin
        ? (saved?.origin ?? requested.origin)
        : requested.origin,
    };
    const credential = await localClientCredential(directory);
    relay = await ensureLocalRelay(
      config,
      credential,
      onDescription,
      directory,
    );
    const selected = { ...config, origin: relay.origin };
    if (!isDeepStrictEqual(saved, selected))
      await writePrivateJson(connectionPath, selected);
    return { ...relay, config: selected, credential };
  } catch (error) {
    await relay?.close();
    throw error;
  } finally {
    await release();
  }
}
