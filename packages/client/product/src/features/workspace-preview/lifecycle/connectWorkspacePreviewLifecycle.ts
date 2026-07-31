import type { WorkspaceDoc, WorkspaceDocumentSnapshot } from '@repo/workspace';
import type { WorkspacePreviewCheckpoint } from '../generation/types';
import type { WorkspacePreviewCheckpointScheduler } from './WorkspacePreviewCheckpointScheduler';

type LifecycleWorkspace = Pick<WorkspaceDoc, 'captureSnapshot' | 'getPages' | 'subscribeRevision'>;

export interface ConnectWorkspacePreviewLifecycleOptions {
  workspace: LifecycleWorkspace;
  scheduler: WorkspacePreviewCheckpointScheduler;
  document?: Document;
  window?: Window;
}

/** Attach a document to one scheduler without introducing a React lifecycle. */
export function connectWorkspacePreviewLifecycle(options: ConnectWorkspacePreviewLifecycleOptions): () => void {
  const document = options.document ?? globalThis.document;
  const window = options.window ?? globalThis.window;
  const checkpoint = (snapshot: WorkspaceDocumentSnapshot = options.workspace.captureSnapshot()): WorkspacePreviewCheckpoint => ({
    snapshot,
    firstPageId: options.workspace.getPages()[0]?.id ?? null,
  });
  const onRevision = (snapshot: WorkspaceDocumentSnapshot) => options.scheduler.documentChanged(checkpoint(snapshot));
  const onVisibilityChange = () => {
    const hidden = document.visibilityState === 'hidden';
    options.scheduler.setCaptureAllowed(!hidden);
    if (hidden) options.scheduler.documentChanged(checkpoint());
  };
  const onPageHide = () => {
    options.scheduler.documentChanged(checkpoint());
    void options.scheduler.flushBestEffort();
  };

  const unsubscribe = options.workspace.subscribeRevision(onRevision);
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
