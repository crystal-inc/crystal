import { isSceneSelectionEditable } from '../../selection/selectionEditDecision';
import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';
import type { SceneSelection } from '../../selection/sceneSelection';
import type { NodeId } from '@repo/engine/nodes';
import type { AlignAxis } from '@repo/engine/operations';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { distributeSelection } from '@/features/editor/core/operations/distributeSelection';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/**
 * Interactive "Distribute …" behavior — reads the current selection from the
 * store and delegates to the canonical distributeSelection op. The canonical
 * op wraps itself in one labeled workspace action so the resulting mutation lands as a single
 * undo entry. No-op when fewer than 3 nodes are selected (distribute needs
 * at least three points to compute a gap).
 */
export async function distributeFromSelection(
  axis: AlignAxis,
  context?: WorkspaceSceneContext,
  selection: SceneSelection = useSelectionStore.getState().selection,
): Promise<void> {
  if (!isSceneSelectionEditable(selection, context)) return;
  const selectedIds = eligibleSceneSelectionNodeIds(selection);
  if (!selectedIds || selectedIds.size < 3) return;
  await distributeSelection(
    { nodeIds: [...selectedIds] as NodeId[], axis },
    context,
  );
}
