import { isSceneSelectionEditable } from '../../selection/selectionEditDecision';
import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';
import type { SceneSelection } from '../../selection/sceneSelection';
import type { NodeId } from '@repo/engine/nodes';
import type { AlignAxis, AlignAnchor } from '@repo/engine/operations';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { alignSelection } from '@/features/editor/core/operations/alignSelection';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/**
 * Interactive "Align …" behavior — reads the current selection from the store
 * and delegates to the canonical alignSelection op. The canonical op wraps
 * itself in `doc.atomic` so the resulting mutation lands as a single undo
 * entry. No-op when fewer than 2 nodes are selected.
 */
export async function alignFromSelection(
  axis: AlignAxis,
  anchor: AlignAnchor,
  context?: WorkspaceSceneContext,
  selection: SceneSelection = useSelectionStore.getState().selection,
): Promise<void> {
  if (!isSceneSelectionEditable(selection, context)) return;
  const selectedIds = eligibleSceneSelectionNodeIds(selection);
  if (!selectedIds || selectedIds.size < 2) return;
  await alignSelection(
    { nodeIds: [...selectedIds] as NodeId[], axis, anchor },
    context,
  );
}
