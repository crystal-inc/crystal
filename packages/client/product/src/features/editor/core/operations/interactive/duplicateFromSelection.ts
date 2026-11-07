import type { CanvasSession } from '../../workspace/canvasSession';
import { readCanvasSelectionOperation } from './canvasSelectionOperation';
import { duplicateNodes } from '@/features/editor/core/operations/duplicateNodes';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/** Cmd/Ctrl+D — duplicate the selection in place; the operation selects the copies. */
export async function duplicateFromSelection(
  canvas?: CanvasSession,
): Promise<void> {
  const source = readCanvasSelectionOperation(canvas);
  if (!source) return;
  const selectedIds = eligibleSceneSelectionNodeIds(source.selection);
  if (!selectedIds || selectedIds.size === 0) return;
  await duplicateNodes(
    { nodeIds: [...selectedIds] },
    source.context,
    source.setSelection,
  );
}
