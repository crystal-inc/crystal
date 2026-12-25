import { useCanvasPorts } from '@/features/editor/core/hooks/useCanvasState';
import { zoomToNodes } from '@/features/editor/core/operations/viewport/zoomToNodes';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';

/**
 * Opens the page holding a frame an agent works on and frames it there. False
 * once the frame is gone; a canvas already replaced is left as it is.
 */
export function useRevealAgentFrame(): (frameId: string) => boolean {
  const doc = useWorkspaceDoc();
  const canvas = useOptionalCanvasSession();
  const ports = useCanvasPorts();
  return (frameId) =>
    canvas && !canvas.binding.isCurrent()
      ? true
      : zoomToNodes(doc, [frameId], ports, canvas);
}
