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
 * RELEASES that handle so the import's acquire doesn't pin the doc + its IDB
 * provider for the rest of the session. The editor re-opens `workspaceId` when
 * the user navigates; the pool coalesces that re-acquire onto the still-warm
 * instance.
 *
 * The release is DELAYED (`IMPORT_HANDOFF_GRACE_MS`), not immediate. The pool's
 * own teardown-defer window (~100ms) is far shorter than a route change + React
 * mount + (for a heavy imported doc) Y.Doc hydration, so an immediate release
 * would let the warm instance tear down before the editor re-acquires — the
 * editor would then rebuild from IndexedDB and the canvas would blank for a beat
 * ("flash then vanish") before the reload finished. Holding the import's handle
 * across the navigation keeps the instance warm: the editor coalesces onto it
 * (no reload, no blank), and this delayed release just drops the now-redundant
 * import ref. Not awaited — the caller navigates immediately.
 */
import { WorkspaceDoc } from '../doc/WorkspaceDoc';

/** How long the import keeps its doc handle warm so the editor's navigation
 *  re-open coalesces onto it instead of rebuilding from IndexedDB. */
const IMPORT_HANDOFF_GRACE_MS = 3000;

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
    // Delayed, fire-and-forget release — see the lifecycle note above. Holding the
    // handle for the grace window lets the editor's navigation re-open coalesce
    // onto the warm instance. A `populate` throw still schedules the release here
    // before propagating, so a failed import never leaks the half-built doc.
    setTimeout(() => void doc.destroy(), IMPORT_HANDOFF_GRACE_MS);
  }
  return { workspaceId };
}
