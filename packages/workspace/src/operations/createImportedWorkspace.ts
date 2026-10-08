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
import { WorkspaceDoc } from '../doc/WorkspaceDoc';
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
): void {
  importHandoffs.get(workspaceDbName(workspaceId, cacheKey))?.();
}

export interface CreateImportedWorkspaceOptions {
  /** Canonical product WorkspaceId; this low-level helper never generates one. */
  workspaceId: string;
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
  dispose: () => void;
}

export async function createImportedWorkspace(
  opts: CreateImportedWorkspaceOptions,
  populate: (doc: WorkspaceDoc) => Promise<void>,
): Promise<CreateImportedWorkspaceResult> {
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
