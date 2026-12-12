import type { FlipAxis } from '@repo/engine/geometry';
import { EditIntentRejectedError } from '@repo/engine/operations';
import { nodeSceneTarget } from '@repo/engine/scene';
import type { CanvasSession } from '../../workspace/canvasSession';
import { readCanvasSelectionOperation } from './canvasSelectionOperation';
import {
  flipEditIntents,
  flipLabel,
  flipSelection,
} from '@/features/editor/core/operations/flipSelection';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import { commitEditIntents } from '@/features/editor/core/workspace/semanticEdits';

/**
 * Shift+H / Shift+V: flip the selection, as the properties panel's flip
 * buttons do. Several layers mirror across their shared box
 * (`flipSelection`); one layer flips about its own box. Either way it is one
 * labelled workspace action, so one undo step.
 */
export async function flipFromSelection(
  axis: FlipAxis,
  canvas?: CanvasSession,
): Promise<void> {
  const source = readCanvasSelectionOperation(canvas);
  if (!source?.graph) return;
  const selectedIds = eligibleSceneSelectionNodeIds(source.selection);
  if (!selectedIds || selectedIds.size === 0) return;
  if (selectedIds.size >= 2) {
    await flipSelection([...selectedIds], axis, canvas);
    return;
  }
  const [id] = selectedIds;
  const node = id === undefined ? undefined : source.graph.getNode(id);
  if (!node) return;
  try {
    await commitEditIntents(
      flipLabel(axis),
      flipEditIntents([{ target: nodeSceneTarget(node.id), node }], axis),
      source.graph,
      undefined,
      source.context?.captureSelection,
      true,
      source.context,
    );
  } catch (error) {
    // The engine refused the edit (a locked layer, a read-only view): a
    // keystroke has nothing to roll back, so it simply does nothing.
    if (!(error instanceof EditIntentRejectedError)) throw error;
  }
}
