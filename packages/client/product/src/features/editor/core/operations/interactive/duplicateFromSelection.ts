import type { CanvasSession } from '../../workspace/canvasSession';
import { readCanvasSelectionOperation } from './canvasSelectionOperation';
import { duplicateAfterPending } from '@/features/editor/core/operations/duplicateNodes';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/** Cmd/Ctrl+D — duplicate the selection in place; the operation selects the copies. */
export async function duplicateFromSelection(
  canvas?: CanvasSession,
): Promise<void> {
  const doc = canvas?.document ?? getCurrentDoc();
  if (!doc) return;
  // Read once earlier duplicates landed: a repeat copies their copies.
  await duplicateAfterPending(doc, () => {
    const source = readCanvasSelectionOperation(canvas);
    if (!source) return null;
    const selectedIds = eligibleSceneSelectionNodeIds(source.selection);
    if (!selectedIds || selectedIds.size === 0) return null;
    return {
      input: { nodeIds: [...selectedIds] },
      context: source.context,
      selectCopies: source.setSelection,
    };
  });
}
