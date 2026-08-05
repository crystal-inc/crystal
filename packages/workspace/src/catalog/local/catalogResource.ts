import { createRefCountedPool, generateId as defaultGenerateId } from '@repo/shared';
import * as Y from 'yjs';
import { Persistence } from '../../persistence/Persistence';
import { createBootstrap, decodeBootstrap, applyBootstrap } from './catalogBootstrap';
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
  generateId?: () => string;
  generatePreviewLeaseNamespace?: () => string;
}

export interface CatalogResource {
  readonly ydoc: Y.Doc;
  readonly persistence: Persistence;
  readonly roots: CatalogStorageRoots;
  readonly listeners: Set<() => void>;
  readonly visitMaxima: Map<string, WorkspaceVisit>;
  readonly generateId: () => string;
  readonly generatePreviewLeaseNamespace: () => string;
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
  teardown(): Promise<void>;
}

export async function acquireCatalogResource(
  options: LocalWorkspaceCatalogOptions,
): Promise<CatalogResource> {
  const dbName = options.dbName ?? DEFAULT_DATABASE_NAME;
  const resource = await catalogPool.acquire(dbName, () =>
    buildCatalogResource(
      dbName,
      options.generateId ?? defaultGenerateId,
      options.generatePreviewLeaseNamespace ?? createPreviewLeaseNamespace,
    ),
  );
  return {
    ...resource,
    release: () => catalogPool.release(dbName, resource.teardown),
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
    const roots = getCatalogRoots(ydoc);
    const bootstrap = await persistence
      .customValues()
      .getOrCreate(BOOTSTRAP_CUSTOM_KEY, () =>
        createBootstrap(generateId, Date.now()),
      );
    sync = createCatalogSync(dbName, ydoc);
    applyBootstrap(ydoc, roots, decodeBootstrap(bootstrap));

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
      async teardown() {
        if (destroyed) return;
        destroyed = true;
        activeResourcesForTests.delete(dbName);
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
