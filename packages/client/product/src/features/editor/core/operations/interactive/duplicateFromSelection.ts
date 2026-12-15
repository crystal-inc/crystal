import type { CanvasSession } from '../../workspace/canvasSession';
import { readCanvasSelectionOperation } from './canvasSelectionOperation';
import { duplicateAfterPending } from '@/features/editor/core/operations/duplicateNodes';
import {
  rememberDuplicate,
  repeatDuplicatePlacement,
  repeatDuplicateTurns,
} from '@/features/editor/core/operations/duplicateRepeat';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/**
 * Cmd/Ctrl+D: duplicate the selection; the operation selects the copies.
 * Duplicating the copies of the last duplicate again repeats how they were
 * placed, or the offset they were moved to (`repeatDuplicatePlacement`);
 * otherwise a free-standing container's copy lands beside it and anything
 * else in place (`planDuplicatePlacement`).
 */
export async function duplicateFromSelection(
  canvas?: CanvasSession,
): Promise<void> {
  const doc = canvas?.document ?? getCurrentDoc();
  if (!doc) return;
  // Read once earlier duplicates landed: a repeat copies their copies.
  await duplicateAfterPending(doc, () => {
    const source = readCanvasSelectionOperation(canvas);
    const graph = source?.graph;
    if (!source || !graph) return null;
    const selectedIds = eligibleSceneSelectionNodeIds(source.selection);
    if (!selectedIds || selectedIds.size === 0) return null;
    const repeat = repeatDuplicatePlacement(graph, selectedIds);
    const placement = repeat ?? 'auto';
    return {
      input: { nodeIds: [...selectedIds] },
      context: source.context,
      selectCopies: source.setSelection,
      placement,
      ...(repeat ? { turns: repeatDuplicateTurns(graph) } : {}),
      onDuplicated: (pairs) =>
        rememberDuplicate(
          graph,
          pairs,
          placement === 'auto' ? null : placement.repeat,
        ),
    };
  });
}
