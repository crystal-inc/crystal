import { useEffect } from 'react';
import type { DesignRunWorkspacePanelV2 } from '../../DesignRunWorkspaceProvider';

/**
 * Tell the run that the canvas is showing its projected checkpoint.
 *
 * The runtime verifies the loaded review against that presentation before any
 * on-canvas approval can carry a grant. It is an effect rather than a render
 * read because it is a statement about what was PUT ON SCREEN, which is what
 * committing this component does.
 */
export function useCanvasCheckpointPresentation(
  panel: DesignRunWorkspacePanelV2,
): void {
  const presentation = panel.checkpointPresentation;
  const report = panel.onCheckpointPresented;
  const projected = presentation?.status === 'PROJECTED';
  const checkpointHash = projected ? presentation.checkpointHash : null;
  const reviewState = panel.reviewState;
  const reviewReady = reviewState?.status === 'READY';
  const reviewHash = reviewState?.status === 'READY' ? reviewState.artifactHash : null;
  useEffect(() => {
    if (!projected || !reviewReady) return;
    report?.();
  }, [projected, reviewReady, checkpointHash, reviewHash, report]);
}
