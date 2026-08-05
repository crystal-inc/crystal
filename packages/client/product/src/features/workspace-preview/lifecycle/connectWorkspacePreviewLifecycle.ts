import type { WorkspaceDoc } from '@repo/workspace';
import type { WorkspacePreviewCheckpoint } from '../generation/types';
import type { WorkspacePreviewCheckpointScheduler } from './WorkspacePreviewCheckpointScheduler';

type LifecycleWorkspace = Pick<
  WorkspaceDoc,
  'captureSnapshot' | 'getPages' | 'getRevision' | 'subscribeRevision'
>;

export interface ConnectWorkspacePreviewLifecycleOptions {
  workspace: LifecycleWorkspace;
  scheduler: WorkspacePreviewCheckpointScheduler;
  document?: Document;
  window?: Window;
}

/**
 * Materialize the render payload plus the first-page identity observed with it.
 * Keeping those together stops a later page reorder from being committed under
 * bytes captured for an earlier document state.
 */
export function workspacePreviewCheckpoint(
  workspace: LifecycleWorkspace,
): WorkspacePreviewCheckpoint {
  return {
    snapshot: workspace.captureSnapshot(),
    firstPageId: workspace.getPages()[0]?.id ?? null,
  };
}

/** Attach a document to one scheduler without introducing a React lifecycle. */
export function connectWorkspacePreviewLifecycle(
  options: ConnectWorkspacePreviewLifecycleOptions,
): () => void {
  const document = options.document ?? globalThis.document;
  const window = options.window ?? globalThis.window;

  const onVisibilityChange = () => {
    options.scheduler.setCaptureAllowed(document.visibilityState !== 'hidden');
  };
  const onPageHide = () => {
    void options.scheduler.flushBestEffort();
  };

  const unsubscribe = options.workspace.subscribeRevision((revision) =>
    options.scheduler.documentChanged(revision),
  );
  options.scheduler.documentChanged(options.workspace.getRevision());
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pagehide', onPageHide);
  options.scheduler.setCaptureAllowed(document.visibilityState !== 'hidden');

  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    unsubscribe();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('pagehide', onPageHide);
    void options.scheduler.flushBestEffort();
    options.scheduler.dispose();
  };
}
