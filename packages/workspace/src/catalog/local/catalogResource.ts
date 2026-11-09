import type { WorkspaceOrigin } from '../../design-document/WorkspaceRef';
import type { LocalWorkspaceCatalogBinding } from './catalogBinding';
import type { WorkspaceStorageNamespace } from '../../persistence/WorkspaceStorageNamespace';
import type { KeyedValueStore } from '../../persistence/KeyedValueStore';
import type { WorkspacePersistenceProvider } from '../../persistence/types';
import {
  remapWorkspaceCatalogTeams,
  applyWorkspaceCatalogUpdate,
  type CatalogBootstrapIds,
  type CatalogTeamAlias,
} from '../hostedCatalog';
import {
  createRefCountedPool,
  generateId as defaultGenerateId,
} from '@repo/shared';
import * as Y from 'yjs';
import { Persistence } from '../../persistence/Persistence';
import {
  createBootstrap,
  decodeBootstrap,
  applyBootstrap,
} from './catalogBootstrap';
import { getCatalogRoots, type CatalogStorageRoots } from './catalogRoots';
import { createCatalogSync, REMOTE_SYNC_ORIGIN } from './catalogSync';
import { createVisitReconciler, readVisitRegister } from './catalogVisits';
import { onlyPagePreviewInvalidations } from '../catalogKeys';
import type { WorkspaceVisit } from '../types';

const DEFAULT_DATABASE_NAME = 'designer-workspace-catalog-v1';
const BOOTSTRAP_CUSTOM_KEY = 'workspace-catalog-bootstrap-v1';

const catalogPool = createRefCountedPool<PooledCatalogResource>();
const activeResourcesForTests = new Map<string, PooledCatalogResource>();
// Failed construction may still own pending bootstrap writes. These are
// retirement owners, not cache entries; retain them until that exact drain wins.
const unpublishedRetirements = new Map<
  string,
  { libraryId: string; retry: () => Promise<void> }
>();
export async function flushRetainedLocalCatalogs(
  libraryId: string,
): Promise<void> {
  for (const [key, owner] of unpublishedRetirements) {
    if (owner.libraryId !== libraryId) continue;
    await owner.retry();
    if (unpublishedRetirements.get(key) === owner)
      unpublishedRetirements.delete(key);
  }
}

export interface LocalWorkspaceCatalogOptions {
  acquireDocument?: LocalWorkspaceCatalogBinding['acquireDocument'];
  /** Applies only when a library has no existing bootstrap record. */
  bootstrapUserId?: string;
  seedWorkspace?: boolean;
  storage?: WorkspaceStorageNamespace;
  origin?: Extract<WorkspaceOrigin, { kind: 'local' }>;
  values?: KeyedValueStore;
  /** Transfers this storage lease to the shared catalog resource. */
  releaseStorage?: () => Promise<void>;
  dbName?: string;
  /** Isolate a remote transport lifetime without changing its persisted database. */
  resourceKey?: string;
  generateId?: () => string;
  generatePreviewLeaseNamespace?: () => string;
  teamAliases?: readonly CatalogTeamAlias[];
  bootstrapIds?: CatalogBootstrapIds;
  remote?: {
    pull(): Promise<Uint8Array>;
    push(update: Uint8Array): Promise<Uint8Array>;
  };
}

export interface CatalogResource {
  readonly storage?: WorkspaceStorageNamespace;
  readonly ydoc: Y.Doc;
  readonly persistence: WorkspacePersistenceProvider;
  readonly values: KeyedValueStore;
  readonly bootstrap: unknown;
  readonly roots: CatalogStorageRoots;
  readonly listeners: Set<() => void>;
  readonly visitMaxima: Map<string, WorkspaceVisit>;
  readonly generateId: () => string;
  readonly generatePreviewLeaseNamespace: () => string;
  flushRemote(): Promise<void>;
  release(): Promise<void>;
}

interface PooledCatalogResource {
  readonly storage?: WorkspaceStorageNamespace;
  readonly ydoc: Y.Doc;
  readonly persistence: WorkspacePersistenceProvider;
  readonly values: KeyedValueStore;
  readonly bootstrap: unknown;
  readonly roots: CatalogStorageRoots;
  readonly listeners: Set<() => void>;
  readonly visitMaxima: Map<string, WorkspaceVisit>;
  readonly generateId: () => string;
  readonly generatePreviewLeaseNamespace: () => string;
  flushRemote(): Promise<void>;
  teardown(): Promise<void>;
}

export async function acquireCatalogResource(
  options: LocalWorkspaceCatalogOptions,
): Promise<CatalogResource> {
  const dbName =
    options.dbName ??
    (options.storage
      ? JSON.stringify(['library-catalog', options.storage.libraryId])
      : DEFAULT_DATABASE_NAME);
  const resourceKey = options.storage
    ? JSON.stringify([
        'library-catalog',
        options.storage.libraryId,
        options.resourceKey ?? dbName,
      ])
    : (options.resourceKey ?? dbName);
  if (options.storage)
    await flushRetainedLocalCatalogs(options.storage.libraryId);
  let adopted = false;
  const resource = await catalogPool.acquire(resourceKey, () => {
    adopted = true;
    return buildCatalogResource(
      dbName,
      options.generateId ?? defaultGenerateId,
      options.generatePreviewLeaseNamespace ?? createPreviewLeaseNamespace,
      options.bootstrapIds,
      options.remote,
      options.teamAliases,
      options.storage,
      options.values,
      { userId: options.bootstrapUserId, seedWorkspace: options.seedWorkspace },
      options.releaseStorage,
      options.storage
        ? (retry) => {
            let closing: Promise<void> | undefined;
            unpublishedRetirements.set(resourceKey, {
              libraryId: options.storage!.libraryId,
              retry: () =>
                (closing ??= retry().catch((error) => {
                  closing = undefined;
                  throw error;
                })),
            });
          }
        : undefined,
    );
  });
  if (!adopted) {
    try {
      await options.releaseStorage?.();
    } catch (error) {
      await catalogPool.release(resourceKey, resource.teardown);
      throw error;
    }
  }
  let released = false;
  let retirement: Promise<void> | undefined;
  let closing: Promise<void> | undefined;
  const release = (): Promise<void> =>
    (closing ??= (async () => {
      if (!released) {
        released = true;
        // The browser pool reports errors to the console. Native owners also
        // retain the exact teardown attempt so the caller can report and retry it.
        await catalogPool.release(resourceKey, () => {
          retirement = resource.teardown();
          return retirement;
        });
        await retirement;
      } else if (retirement) {
        retirement = resource.teardown();
        await retirement;
      }
    })().catch((error) => {
      closing = undefined;
      throw error;
    }));
  return { ...resource, release };
}

export function inspectLocalWorkspaceCatalogResourcesForTests(
  dbName: string,
): number {
  return activeResourcesForTests.has(dbName) ? 1 : 0;
}

async function buildCatalogResource(
  dbName: string,
  generateId: () => string,
  generatePreviewLeaseNamespace: () => string,
  bootstrapIds?: LocalWorkspaceCatalogOptions['bootstrapIds'],
  remote?: LocalWorkspaceCatalogOptions['remote'],
  teamAliases: readonly CatalogTeamAlias[] = [],
  storage?: WorkspaceStorageNamespace,
  injectedValues?: KeyedValueStore,
  initial?: { userId?: string; seedWorkspace?: boolean },
  releaseStorage?: () => Promise<void>,
  retainFailedRetirement?: (retry: () => Promise<void>) => void,
): Promise<PooledCatalogResource> {
  if (storage && !injectedValues)
    throw new Error('Journal catalog requires keyed values');
  const ydoc = new Y.Doc();
  let persistence: WorkspacePersistenceProvider;
  let values: KeyedValueStore;
  try {
    persistence = storage
      ? storage.forDocument('catalog').create(dbName, ydoc)
      : new Persistence(dbName, ydoc);
    if (injectedValues) values = injectedValues;
    else if (persistence instanceof Persistence)
      values = persistence.customValues();
    else throw new Error('Journal catalog requires keyed values');
  } catch (error) {
    ydoc.destroy();
    throw error;
  }

  let sync: ReturnType<typeof createCatalogSync> | undefined;
  try {
    await persistence.whenSynced();
    if (remote) {
      const state = await remote.pull();
      applyWorkspaceCatalogUpdate(ydoc, state, teamAliases, REMOTE_SYNC_ORIGIN);
    } else {
      remapWorkspaceCatalogTeams(ydoc, teamAliases, REMOTE_SYNC_ORIGIN);
    }
    const roots = getCatalogRoots(ydoc);
    let bootstrap = await values.getOrCreate(BOOTSTRAP_CUSTOM_KEY, () =>
      createBootstrap(generateId, Date.now(), bootstrapIds, initial),
    );
    if (
      bootstrapIds &&
      decodeBootstrap(bootstrap).team.id !== bootstrapIds.teamId
    ) {
      bootstrap = createBootstrap(
        generateId,
        decodeBootstrap(bootstrap).team.createdAt,
        bootstrapIds,
      );
      await values.put(BOOTSTRAP_CUSTOM_KEY, bootstrap);
    }
    if (!storage) sync = createCatalogSync(dbName, ydoc, teamAliases);
    applyBootstrap(ydoc, roots, decodeBootstrap(bootstrap));
    // Full-state pushes make retries idempotent and merge writes from other devices.
    // An authenticated remote catalog must acknowledge its initial state before
    // collection screens can present it as durable.
    let remotePending = false;
    let remoteFlush = Promise.resolve();
    const pushRemote = async () => {
      if (!remote) return;
      remotePending = true;
      const run = remoteFlush.then(async () => {
        if (!remotePending) return;
        remotePending = false;
        try {
          const state = await remote.push(Y.encodeStateAsUpdate(ydoc));
          applyWorkspaceCatalogUpdate(
            ydoc,
            state,
            teamAliases,
            REMOTE_SYNC_ORIGIN,
          );
        } catch (error) {
          remotePending = true;
          throw error;
        }
      });
      remoteFlush = run.catch(() => undefined);
      await run;
    };
    await persistence.flush();
    if (remote) await pushRemote();
    const pushOnChange = (_update: Uint8Array, origin: unknown) => {
      if (!remote || origin === REMOTE_SYNC_ORIGIN) return;
      void pushRemote().catch(() => undefined);
    };
    ydoc.on('update', pushOnChange);
    const polling = remote
      ? setInterval(() => {
          void remote
            .pull()
            .then((state) => {
              applyWorkspaceCatalogUpdate(
                ydoc,
                state,
                teamAliases,
                REMOTE_SYNC_ORIGIN,
              );
              if (remotePending) return pushRemote();
            })
            .catch(() => undefined);
        }, 5_000)
      : undefined;

    const listeners = new Set<() => void>();
    const visitMaxima = new Map<string, WorkspaceVisit>();
    for (const [key, yVisit] of roots.visits) {
      visitMaxima.set(key, readVisitRegister(yVisit));
    }
    const notify = () => {
      for (const listener of [...listeners]) listener();
    };
    // A page-preview bump changes no listing; only its own repository reports it.
    const observeRoot = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
      if (onlyPagePreviewInvalidations(events, roots.previews)) return;
      notify();
    };
    const observedRoots = Object.values(roots);
    observedRoots.forEach((root) => root.observeDeep(observeRoot));
    const reconcileVisits = createVisitReconciler(
      ydoc,
      roots.visits,
      visitMaxima,
      REMOTE_SYNC_ORIGIN,
    );
    ydoc.on('afterTransaction', reconcileVisits);
    let destroyed = false;
    let retiring: Promise<void> | undefined;
    let detached = false;

    const resource: PooledCatalogResource = {
      storage,
      ydoc,
      persistence,
      values,
      bootstrap,
      roots,
      listeners,
      visitMaxima,
      generateId,
      generatePreviewLeaseNamespace,
      flushRemote: async () => {
        await persistence.flush();
        await pushRemote();
      },
      teardown() {
        if (destroyed) return Promise.resolve();
        return (retiring ??= (async () => {
          if (!detached) {
            detached = true;
            clearInterval(polling);
            ydoc.off('update', pushOnChange);
            observedRoots.forEach((root) => root.unobserveDeep(observeRoot));
            ydoc.off('afterTransaction', reconcileVisits);
            listeners.clear();
            sync?.destroy();
          }
          await remoteFlush;
          await persistence.destroy();
          await releaseStorage?.();
          ydoc.destroy();
          destroyed = true;
          if (activeResourcesForTests.get(dbName) === resource)
            activeResourcesForTests.delete(dbName);
        })().catch((error) => {
          retiring = undefined;
          throw error;
        }));
      },
    };
    activeResourcesForTests.set(dbName, resource);
    return resource;
  } catch (error) {
    sync?.destroy();
    const retire = async () => {
      await persistence.destroy();
      await releaseStorage?.();
      ydoc.destroy();
    };
    try {
      await retire();
    } catch (cleanupError) {
      if (retainFailedRetirement) retainFailedRetirement(retire);
      else throw cleanupError;
    }
    throw error;
  }
}

function createPreviewLeaseNamespace(): string {
  return globalThis.crypto.randomUUID();
}
