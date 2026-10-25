import type { WorkspaceDoc } from '@repo/workspace';
import type { WorkspacePreviewCheckpointScheduler } from './WorkspacePreviewCheckpointScheduler';
export { workspacePreviewCheckpoint } from '../generation/workspacePreviewCheckpoint';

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
