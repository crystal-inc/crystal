/**
 * Open a brand-new `WorkspaceDoc` for an import, let `populate` fill it, and hand
 * back just the new `workspaceId` for the caller to navigate to.
 *
 * The shared "import → new workspace" orchestration. Every bulk importer (web
 * capture, `.fig` archive, paste-as-new, …) creates a fresh workspace the same
 * way; only the INSERT differs (a single page vs many, with or without warnings).
 * This helper owns the parts that never differ — id generation, the pooled open,
 * and the handle lifecycle — and takes a `populate` callback for the rest. The
 * callback receives the live doc and does whatever feature-specific writing it
 * needs (create pages, `insertNodeForest`, …).
 *
 * Lifecycle (why the import doesn't leak a doc): `WorkspaceDoc.open` acquires a
 * REF-COUNTED pool handle. Once the doc is populated + persisted, this helper
 * RELEASES that handle (`doc.destroy()`, fire-and-forget). The editor re-opens
 * `workspaceId` when the user navigates; the pool coalesces that re-acquire onto
 * the still-warm instance (or, if the brief defer window elapsed, the editor
 * reloads from IndexedDB — the writes were already persisted). Releasing here is
 * what stops the import's acquire from pinning the doc + its IDB provider for the
 * rest of the session. The destroy is deliberately NOT awaited: awaiting would
 * block the import on the pool's teardown-defer window and tear the doc down
 * before the navigation re-open could coalesce onto it.
 */
import { WorkspaceDoc } from '../doc/WorkspaceDoc';

export interface CreateImportedWorkspaceOptions {
  /** Display name for the new workspace (e.g. the URL host or `.fig` filename). */
  workspaceName: string;
}

export async function createImportedWorkspace(
  opts: CreateImportedWorkspaceOptions,
  populate: (doc: WorkspaceDoc) => Promise<void>,
): Promise<{ workspaceId: string }> {
  const workspaceId = crypto.randomUUID();
  const doc = await WorkspaceDoc.open({ workspaceId, workspaceName: opts.workspaceName });
  try {
    await populate(doc);
  } finally {
    // Fire-and-forget release — see the lifecycle note above. A `populate` throw
    // still releases the handle here before propagating, so a failed import
    // never leaks the half-built doc.
    void doc.destroy();
  }
  return { workspaceId };
}
