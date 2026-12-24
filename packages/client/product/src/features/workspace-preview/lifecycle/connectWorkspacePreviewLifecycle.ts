import {
  canReplicateForPreview,
  type PreviewDocumentSize,
} from '../automaticPreviewBudget';
import type { WorkspaceDoc } from '@repo/workspace';
import type { WorkspacePreviewCheckpointScheduler } from './WorkspacePreviewCheckpointScheduler';
export { workspacePreviewCheckpoint } from '../generation/workspacePreviewCheckpoint';

type LifecycleWorkspace = PreviewDocumentSize &
  Pick<
    WorkspaceDoc,
    'captureSnapshot' | 'getUserPages' | 'getRevision' | 'subscribeRevision'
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
  if (!canReplicateForPreview(options.workspace))
    return () => options.scheduler.dispose();
  const document = options.document ?? globalThis.document;
  const window = options.window ?? globalThis.window;

  // The card a preview feeds is only seen outside this editor, and a bake costs
  // the editor's own thread seconds on a large file (serialize the whole
  // document, rebuild it, render it). So a bake never runs while the editor
  // is on screen: the document is captured when the editor is hidden or left
  // (`pagehide` and disconnect flush below), never in the middle of work.
  const captureAllowed = () => document.visibilityState === 'hidden';
  const onVisibilityChange = () => {
    options.scheduler.setCaptureAllowed(captureAllowed());
  };
  const onPageHide = () => {
    void options.scheduler.flushBestEffort();
  };

  let cleaned = false;
  // One identity read per task: a burst of transactions settles to one state.
  let observed = false;
  const unsubscribe = options.workspace.subscribeRevision(() => {
    if (observed) return;
    observed = true;
    queueMicrotask(() => {
      observed = false;
      if (!cleaned)
        options.scheduler.documentChanged(options.workspace.getRevision());
    });
  });
  options.scheduler.documentChanged(options.workspace.getRevision());
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pagehide', onPageHide);
  options.scheduler.setCaptureAllowed(captureAllowed());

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
