import { mkdir, realpath } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { lock } from 'proper-lockfile';
import {
  configureLocalClients,
  localClientCredential,
  localServerEntry,
} from './clientConfiguration.js';
import { claimLocalAddress, ensureLocalRelay } from './ensureLocalRelay.js';
import { authenticateRelay } from './relayAuthentication.js';
import {
  readLocalConfiguration,
  writePrivateJson,
  type LocalConfiguration,
  type ToolCatalog,
} from './localConfiguration.js';

async function lockRelayDirectory(connectionPath: string) {
  await mkdir(dirname(connectionPath), { recursive: true, mode: 0o700 });
  const directory = await realpath(dirname(connectionPath));
  const release = await lock(directory, {
    lockfilePath: join(directory, 'relay.lock'),
    retries: { retries: 150, minTimeout: 50, maxTimeout: 100, factor: 1.2 },
  });
  return { directory, release };
}

/**
 * A native host reasserts its selected address without replacing its listener. Answers whether
 * discovery named another address, so the caller can bring agent apps back as well.
 */
export async function publishLocalRelay(
  connectionPath: string,
  configuration: LocalConfiguration,
): Promise<boolean> {
  const { release } = await lockRelayDirectory(connectionPath);
  try {
    const saved = await readLocalConfiguration(connectionPath).catch(
      (error: unknown) => {
        if (
          error instanceof SyntaxError ||
          (error instanceof Error &&
            (error.message === 'MCP_CONNECTION_INVALID' ||
              ('code' in error &&
                (error.code === 'ENOENT' || error.code === 'ERR_INVALID_URL'))))
        )
          return undefined;
        throw error;
      },
    );
    if (!isDeepStrictEqual(saved, configuration))
      await writePrivateJson(connectionPath, configuration);
    return saved !== undefined && saved.origin !== configuration.origin;
  } finally {
    await release();
  }
}

/** Selection and discovery publication are one installation-wide transaction. */
export async function acquireLocalRelay(
  connectionPath: string,
  onDescription: (catalog: ToolCatalog) => Promise<void>,
  options?: { configuration: LocalConfiguration; useSavedOrigin: boolean },
) {
  const { directory, release } = await lockRelayDirectory(connectionPath);
  let relay: Awaited<ReturnType<typeof ensureLocalRelay>> | undefined;
  let moved = false;
  try {
    const saved = options
      ? await readLocalConfiguration(connectionPath).catch(() => undefined)
      : await readLocalConfiguration(connectionPath);
    const requested = options?.configuration ?? saved;
    if (!requested) throw new Error('MCP_CONNECTION_MISSING');
    const credential = await localClientCredential(directory);
    // A relay that once had to move keeps its saved address only while it still serves there
    // (a stdio client may have started it); otherwise the installation goes back to its own
    // default. Both are decided under the lock, so no other starter binds meanwhile.
    const savedAndServing =
      options?.useSavedOrigin &&
      saved?.origin !== undefined &&
      saved.origin !== requested.origin &&
      (await authenticateRelay(
        { ...requested, origin: saved.origin },
        credential,
        saved.origin,
      ));
    const config = {
      ...requested,
      origin: savedAndServing ? saved!.origin : requested.origin,
    };
    // Only the desktop passes its own settings: a stdio client starts from discovery.
    relay = await ensureLocalRelay(
      config,
      credential,
      onDescription,
      directory,
      options ? 'desktop' : 'stdio',
      connectionPath,
    );
    const selected = { ...config, origin: relay.origin };
    if (!isDeepStrictEqual(saved, selected))
      await writePrivateJson(connectionPath, selected);
    moved =
      !options &&
      relay.owned &&
      saved !== undefined &&
      saved.origin !== selected.origin &&
      selected.clientName !== undefined;
    return { ...relay, config: selected, credential };
  } catch (error) {
    await relay?.close();
    throw error;
  } finally {
    await release();
    // A stdio client (Claude) started the relay while Crystal was closed and had to move it:
    // agent apps connected by address follow now, not only at Crystal's next start.
    if (moved && relay)
      await followMovedRelay(connectionPath, relay.origin).catch(
        () => undefined,
      );
  }
}

/**
 * The desktop serving away from its own address takes it back once it can (`claimLocalAddress`),
 * and publishes it for stdio clients in the same transaction. Answers the relay now serving the
 * address, or who still holds it.
 */
export async function reclaimLocalRelay(
  connectionPath: string,
  onDescription: (catalog: ToolCatalog) => Promise<void>,
  configuration: LocalConfiguration,
  retired: Set<string>,
) {
  const { directory, release } = await lockRelayDirectory(connectionPath);
  try {
    const credential = await localClientCredential(directory);
    const claim = await claimLocalAddress(
      configuration,
      credential,
      onDescription,
      directory,
      connectionPath,
      retired,
    );
    if (typeof claim !== 'object') return claim;
    try {
      await writePrivateJson(connectionPath, configuration);
    } catch (error) {
      await claim.close();
      throw error;
    }
    return { ...claim, config: configuration, credential };
  } finally {
    await release();
  }
}

async function followMovedRelay(connectionPath: string, origin: string) {
  const configuration = await readLocalConfiguration(connectionPath);
  if (!configuration.clientName || configuration.origin !== origin) return;
  await configureLocalClients(
    localServerEntry(
      resolve(process.argv[1]!),
      connectionPath,
      configuration.clientName,
      origin,
    ),
    connectionPath,
    'existing',
  );
}
