/**
 * Open a brand-new `WorkspaceDoc` for an import, let `populate` fill it, register
 * it in the workspace index, and hand the live doc off to the editor's navigation
 * open — WITHOUT a teardown gap.
 *
 * The shared "import → new workspace" orchestration. Every bulk importer (web
 * capture, `.fig` archive, paste-as-new, …) creates a fresh workspace the same
 * way; only the INSERT differs (a single page vs many). This helper owns the
 * parts that never differ — id generation, the pooled open, index registration,
 * and the handle lifecycle — and takes a `populate` callback for the rest.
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
 * INDEX. The new workspace is registered in `WorkspaceIndex` here, at import
 * time, so the picker (which subscribes to the index) lists it immediately under
 * its real name — instead of only after the editor opens it.
 */
import { WorkspaceDoc } from '../doc/WorkspaceDoc';
import { createWorkspaceIndex } from '../doc/WorkspaceIndex';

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
export function claimImportHandoff(workspaceId: string): void {
  importHandoffs.get(workspaceId)?.();
}

export interface CreateImportedWorkspaceOptions {
  /** Display name for the new workspace (e.g. the URL host or `.fig` filename). */
  workspaceName: string;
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
  const workspaceId = crypto.randomUUID();
  const doc = await WorkspaceDoc.open({ workspaceId, workspaceName: opts.workspaceName });

  try {
    await populate(doc);
  } catch (err) {
    // A failed import never leaks the half-built doc, and never registers an
    // index entry or a handoff.
    void doc.destroy();
    throw err;
  }

  // Register in the index now → the picker lists it immediately under its name.
  const index = await createWorkspaceIndex();
  index.addWorkspace({ id: workspaceId, name: opts.workspaceName });
  void index.destroy();

  // Hold the doc warm; hand it off to the editor's open (`claimImportHandoff`).
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    importHandoffs.delete(workspaceId);
    clearTimeout(safetyNet);
    void doc.destroy();
  };
  importHandoffs.set(workspaceId, release);
  const safetyNet = setTimeout(release, HANDOFF_SAFETY_NET_MS);
  // In Node (tests, SSR) don't let the safety-net timer keep the process alive;
  // no-op in the browser where setTimeout returns a number.
  (safetyNet as unknown as { unref?: () => void }).unref?.();

  return { workspaceId, dispose: release };
}
