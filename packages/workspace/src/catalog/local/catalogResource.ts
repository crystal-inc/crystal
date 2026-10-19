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
import type { WorkspaceVisit } from '../types';

const DEFAULT_DATABASE_NAME = 'designer-workspace-catalog-v1';
const BOOTSTRAP_CUSTOM_KEY = 'workspace-catalog-bootstrap-v1';

const catalogPool = createRefCountedPool<PooledCatalogResource>();
const activeResourcesForTests = new Map<string, PooledCatalogResource>();

export interface LocalWorkspaceCatalogOptions {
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
  readonly ydoc: Y.Doc;
  readonly persistence: Persistence;
  readonly roots: CatalogStorageRoots;
  readonly listeners: Set<() => void>;
  readonly visitMaxima: Map<string, WorkspaceVisit>;
  readonly generateId: () => string;
  readonly generatePreviewLeaseNamespace: () => string;
  flushRemote(): Promise<void>;
  release(): Promise<void>;
}

interface PooledCatalogResource {
  readonly ydoc: Y.Doc;
  readonly persistence: Persistence;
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
  const dbName = options.dbName ?? DEFAULT_DATABASE_NAME;
  const resourceKey = options.resourceKey ?? dbName;
  const resource = await catalogPool.acquire(resourceKey, () =>
    buildCatalogResource(
      dbName,
      options.generateId ?? defaultGenerateId,
      options.generatePreviewLeaseNamespace ?? createPreviewLeaseNamespace,
      options.bootstrapIds,
      options.remote,
      options.teamAliases,
    ),
  );
  return {
    ...resource,
    release: () => catalogPool.release(resourceKey, resource.teardown),
  };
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
): Promise<PooledCatalogResource> {
  const ydoc = new Y.Doc();
  let persistence: Persistence;
  try {
    persistence = new Persistence(dbName, ydoc);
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
    let bootstrap = await persistence
      .customValues()
      .getOrCreate(BOOTSTRAP_CUSTOM_KEY, () =>
        createBootstrap(generateId, Date.now(), bootstrapIds),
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
      await persistence.customValues().put(BOOTSTRAP_CUSTOM_KEY, bootstrap);
    }
    sync = createCatalogSync(dbName, ydoc, teamAliases);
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
    const observedRoots = Object.values(roots);
    observedRoots.forEach((root) => root.observeDeep(notify));
    const reconcileVisits = createVisitReconciler(
      ydoc,
      roots.visits,
      visitMaxima,
      REMOTE_SYNC_ORIGIN,
    );
    ydoc.on('afterTransaction', reconcileVisits);
    let destroyed = false;

    const resource: PooledCatalogResource = {
      ydoc,
      persistence,
      roots,
      listeners,
      visitMaxima,
      generateId,
      generatePreviewLeaseNamespace,
      flushRemote: pushRemote,
      async teardown() {
        if (destroyed) return;
        destroyed = true;
        activeResourcesForTests.delete(dbName);
        clearInterval(polling);
        ydoc.off('update', pushOnChange);
        await remoteFlush;
        observedRoots.forEach((root) => root.unobserveDeep(notify));
        ydoc.off('afterTransaction', reconcileVisits);
        listeners.clear();
        sync?.destroy();
        await persistence.destroy();
        ydoc.destroy();
      },
    };
    activeResourcesForTests.set(dbName, resource);
    return resource;
  } catch (error) {
    sync?.destroy();
    await persistence.destroy();
    ydoc.destroy();
    throw error;
  }
}

function createPreviewLeaseNamespace(): string {
  return globalThis.crypto.randomUUID();
}
