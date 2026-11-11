import type { WorkspaceStorageNamespace } from '../persistence/WorkspaceStorageNamespace';
import type { WorkspaceStorageBinding } from '../persistence/types';
/**
 * Open a brand-new `WorkspaceDoc` for an import, let `populate` fill it, register
 * it in the product catalog, and hand the live doc off to the editor's navigation
 * open — WITHOUT a teardown gap.
 *
 * The shared "import → new workspace" orchestration. Every bulk importer (web
 * capture, `.fig` archive, paste-as-new, …) creates a fresh workspace the same
 * way; only the INSERT differs (a single page vs many). This helper owns the
 * parts that never differ — the pooled open, registration timing, and the
 * handle lifecycle — and takes a `populate` callback for the rest. Canonical ID
 * generation belongs to the product application layer and is passed in here.
 *
 * LIFECYCLE (why content never "flashes then vanishes"). `WorkspaceDoc.open`
 * acquires a REF-COUNTED pool handle. The import HOLDS that handle (it does NOT
 * release on a timer) and registers a releaser in `importHandoffs`. When the user
 * navigates into the editor, the editor's bootstrap re-opens the same id (the
 * pool coalesces onto this still-warm instance) and then calls
 * `claimImportHandoff(id)`, which drops the import's ref — but only AFTER the
 * editor's ref is in, so the pool refcount never reaches 0 and the warm doc is
 * never torn down. This is deterministic: the (unbounded) wait for the user to
 * click "Open workspace" no longer races a grace timer. If the import is never
 * opened (the user abandons it), `dispose()` — or a long safety-net timeout —
 * releases the handle so it can't pin the doc + IDB forever.
 *
 * REGISTRATION. The injected callback runs only after content population has
 * completed. If either phase fails, the half-built document is closed and its
 * persistence database is deleted so no unreachable content is left behind.
 * Before opening, the helper atomically reserves a brand-new persistence
 * database; an existing or concurrent owner is rejected without population.
 * Cleanup therefore deletes only storage this import demonstrably created.
 */
import { WorkspaceDoc } from '../design-document/WorkspaceDoc';
import { reserveNewWorkspaceDatabase } from '../persistence/Persistence';
import { workspaceDbName } from '../persistence/types';

/** workspaceId → releaser for the import's held pool handle (see lifecycle note). */
const importHandoffs = new Map<string, () => void>();

/** Safety net: release an unclaimed import handle so it can't pin a doc forever. */
const HANDOFF_SAFETY_NET_MS = 60_000;

/**
 * Claim a pending import handoff: the editor calls this right after it opens a
 * workspace, to release the import's held doc handle now that the editor holds
 * its own ref. No-op when there's no pending import for this id (the common
 * case — a normal, non-imported open).
 */
export function claimImportHandoff(
  workspaceId: string,
  cacheKey?: string,
  storage?: WorkspaceStorageBinding,
): void {
  importHandoffs.get(
    storage?.poolKey ?? workspaceDbName(workspaceId, cacheKey),
  )?.();
}

export interface CreateImportedWorkspaceOptions {
  /** Native resources must be bound before the pooled document is constructed. */
  acquireDocument?: (input: {
    workspaceId: string;
    workspaceName: string;
    storage: WorkspaceStorageBinding;
  }) => Promise<{
    doc: WorkspaceDoc;
    prepareForPublication(): Promise<void>;
    close(): Promise<void>;
  }>;
  /** Canonical product WorkspaceId; this low-level helper never generates one. */
  workspaceId: string;
  namespace?: WorkspaceStorageNamespace;
  attemptId?: string;
  /** Must read committed catalog metadata when resuming publication after a crash. */
  isRegistered?: () => Promise<boolean>;
  /** Optional host-owned storage identity and temporary population guard. */
  cacheKey?: string;
  prepare?: (doc: WorkspaceDoc) => Promise<() => void>;
  /** Display name for the new workspace (e.g. the URL host or `.fig` filename). */
  workspaceName: string;
  /** Register metadata after, and only after, successful document population. */
  register: () => Promise<void>;
}

export interface CreateImportedWorkspaceResult {
  workspaceId: string;
  /**
   * Release the import's held doc handle WITHOUT handing it to the editor — call
   * this if the user abandons the import (cancel / close the dialog) so the warm
   * doc doesn't linger until the safety net. Idempotent. Harmless to skip when
   * the user navigates into the editor (that path releases via the claim).
   */
  dispose: () => void | Promise<void>;
}

export async function createImportedWorkspace(
  opts: CreateImportedWorkspaceOptions,
  populate: (doc: WorkspaceDoc) => Promise<void>,
): Promise<CreateImportedWorkspaceResult> {
  if (opts.acquireDocument && !opts.namespace)
    throw new Error('A native document factory requires its native namespace');
  if (opts.namespace)
    return createDurableImport(opts, opts.namespace, populate);
  const { workspaceId } = opts;
  const dbName = workspaceDbName(workspaceId, opts.cacheKey);
  await reserveNewWorkspaceDatabase(dbName);
  let doc: WorkspaceDoc | undefined;
  let retire: (() => void) | undefined;

  try {
    doc = await WorkspaceDoc.open({
      workspaceId,
      workspaceName: opts.workspaceName,
      cacheKey: opts.cacheKey,
    });
    retire = await opts.prepare?.(doc);
    await populate(doc);
    await opts.register();
  } catch (err) {
    retire?.();
    await cleanFailedImport(doc, dbName, err);
    throw err;
  }

  // Hold the doc warm; hand it off to the editor's open (`claimImportHandoff`).
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    if (importHandoffs.get(dbName) === release) importHandoffs.delete(dbName);
    retire?.();
    clearTimeout(safetyNet);
    void doc.destroy();
  };
  importHandoffs.set(dbName, release);
  const safetyNet = setTimeout(release, HANDOFF_SAFETY_NET_MS);
  // In Node (tests, SSR) don't let the safety-net timer keep the process alive;
  // no-op in the browser where setTimeout returns a number.
  (safetyNet as unknown as { unref?: () => void }).unref?.();

  return { workspaceId, dispose: release };
}

async function cleanFailedImport(
  doc: WorkspaceDoc | undefined,
  dbName: string,
  primaryError: unknown,
): Promise<void> {
  const cleanupErrors: unknown[] = [];
  try {
    await doc?.destroy();
  } catch (error) {
    cleanupErrors.push(error);
  }
  try {
    await deleteWorkspaceDatabase(dbName);
  } catch (error) {
    cleanupErrors.push(error);
  }
  if (
    cleanupErrors.length > 0 &&
    (typeof primaryError === 'object' || typeof primaryError === 'function') &&
    primaryError !== null
  ) {
    try {
      Object.defineProperty(primaryError, 'cleanupErrors', {
        configurable: true,
        value: cleanupErrors,
      });
    } catch {
      // Preserve the primary import error when it is frozen/non-extensible.
    }
  }
}

function deleteWorkspaceDatabase(dbName: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(dbName);
    request.onsuccess = () => resolve();
    request.onerror = () =>
      reject(
        request.error ??
          new Error(`Failed to delete imported workspace database "${dbName}"`),
      );
    request.onblocked = () =>
      reject(
        new Error(
          `Deletion of imported workspace database "${dbName}" was blocked`,
        ),
      );
  });
}

/** In-flight imports are canonical operation owners, scoped to a native library and attempt. */
const durableImports = new Map<
  string,
  { libraryId: string; promise: Promise<CreateImportedWorkspaceResult> }
>();
const durableHandoffs = new Map<
  string,
  { libraryId: string; release: () => Promise<void> }
>();
const retainedImports = new Map<
  string,
  { libraryId: string; close: () => Promise<void> }
>();
function retainImportOwner(
  key: string,
  libraryId: string,
  close: () => Promise<void>,
): void {
  let closing: Promise<void> | undefined;
  retainedImports.set(key, {
    libraryId,
    close: () => {
      closing ??= Promise.resolve()
        .then(close)
        .catch((error) => {
          closing = undefined;
          throw error;
        });
      return closing;
    },
  });
}
async function drainRetainedImport(key: string): Promise<void> {
  const retained = retainedImports.get(key);
  if (!retained) return;
  await retained.close();
  if (retainedImports.get(key) === retained) retainedImports.delete(key);
}
/** Drain owned unpublished imports before a library is retired or its identity changes. */
export async function flushPendingImports(libraryId: string): Promise<void> {
  while (true) {
    const active = [...durableImports.values()].filter(
      (entry) => entry.libraryId === libraryId,
    );
    if (active.length)
      await Promise.allSettled(active.map((entry) => entry.promise));
    for (const [key, retained] of retainedImports)
      if (retained.libraryId === libraryId) await drainRetainedImport(key);
    const handoffs = [...durableHandoffs.values()].filter(
      (entry) => entry.libraryId === libraryId,
    );
    await Promise.all(handoffs.map((entry) => entry.release()));
    if (
      ![
        ...durableImports.values(),
        ...retainedImports.values(),
        ...durableHandoffs.values(),
      ].some((entry) => entry.libraryId === libraryId)
    )
      return;
  }
}
function createDurableImport(
  opts: CreateImportedWorkspaceOptions,
  namespace: WorkspaceStorageNamespace,
  populate: (doc: WorkspaceDoc) => Promise<void>,
): Promise<CreateImportedWorkspaceResult> {
  const attemptId = opts.attemptId;
  if (!attemptId)
    return Promise.reject(new Error('Durable imports require an attempt ID'));
  const key = JSON.stringify([
    namespace.libraryId,
    opts.workspaceId,
    attemptId,
  ]);
  const existing = durableImports.get(key);
  if (existing) return existing.promise;
  const result = drainRetainedImport(key).then(() =>
    runDurableImport(opts, namespace, attemptId, populate, key),
  );
  const operation = { libraryId: namespace.libraryId, promise: result };
  durableImports.set(key, operation);
  void result
    .finally(() => {
      if (durableImports.get(key) === operation) durableImports.delete(key);
    })
    .catch(() => {});
  return result;
}
async function runDurableImport(
  opts: CreateImportedWorkspaceOptions,
  namespace: WorkspaceStorageNamespace,
  attemptId: string,
  populate: (doc: WorkspaceDoc) => Promise<void>,
  key: string,
): Promise<CreateImportedWorkspaceResult> {
  const reservation = await namespace.reserve(opts.workspaceId, attemptId);
  const storage = namespace.forDocument(opts.workspaceId);
  let doc: WorkspaceDoc | undefined;
  let retire: (() => void) | undefined;
  let populated = false;
  let ownedDocument:
    | Awaited<
        ReturnType<
          NonNullable<CreateImportedWorkspaceOptions['acquireDocument']>
        >
      >
    | undefined;
  try {
    const state = await namespace.inspect(reservation);
    populated = state !== 'reserved';
    if (!populated) await namespace.restartReserved(reservation);
    const input = {
      workspaceId: opts.workspaceId,
      workspaceName: opts.workspaceName,
      storage,
    };
    ownedDocument = await opts.acquireDocument?.(input);
    doc = ownedDocument?.doc ?? (await WorkspaceDoc.open(input));
    retire = await opts.prepare?.(doc);
    if (!populated) {
      await populate(doc);
    }
    // Resuming a populated reservation must prove its resources again too.
    await ownedDocument?.prepareForPublication();
    if (!populated) {
      await doc.flushPersistence();
      await namespace.markPopulated(reservation);
      populated = true;
    }
    if (state !== 'published') {
      if (!(await opts.isRegistered?.())) await opts.register();
      await namespace.markPublished(reservation);
    }
  } catch (error) {
    const cleanupErrors: unknown[] = [];
    try {
      retire?.();
    } catch (cause) {
      cleanupErrors.push(cause);
    }
    // Keep the actual pool handle when the drain is unknown or blocked. A retry
    // must finish that lifetime before resetting private storage.
    let drained = true;
    try {
      if (ownedDocument) await ownedDocument.close();
      else await doc?.destroy();
    } catch (cause) {
      drained = false;
      cleanupErrors.push(cause);
      const pending = doc;
      if (pending)
        retainImportOwner(key, namespace.libraryId, () =>
          ownedDocument ? ownedDocument.close() : pending.destroy(),
        );
    }
    if (drained && !populated)
      try {
        await namespace.releaseOwned(reservation);
      } catch (cause) {
        cleanupErrors.push(cause);
      }
    if (
      cleanupErrors.length &&
      error instanceof Error &&
      Object.isExtensible(error)
    )
      Object.defineProperty(error, 'cleanupErrors', {
        value: cleanupErrors,
        configurable: true,
      });
    throw error;
  }
  const owned = doc;
  let released: Promise<void> | undefined;
  const release = () => {
    if (released) return released;
    if (importHandoffs.get(storage.poolKey) === handoff)
      importHandoffs.delete(storage.poolKey);
    clearTimeout(timer);
    retire?.();
    released = (ownedDocument ? ownedDocument.close() : owned.destroy()).then(
      () => {
        if (durableHandoffs.get(key)?.release === release)
          durableHandoffs.delete(key);
      },
    );
    void released.catch(() => {
      released = undefined;
      retainImportOwner(key, namespace.libraryId, release);
    });
    return released;
  };
  const handoff = () => {
    void release().catch(() => {});
  };
  const timer = setTimeout(handoff, HANDOFF_SAFETY_NET_MS);
  (timer as unknown as { unref?: () => void }).unref?.();
  importHandoffs.set(storage.poolKey, handoff);
  durableHandoffs.set(key, { libraryId: namespace.libraryId, release });
  return { workspaceId: opts.workspaceId, dispose: release };
}
