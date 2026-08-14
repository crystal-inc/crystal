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
): Promise<void> {
  const selectedIds = eligibleSceneSelectionNodeIds(
    useSelectionStore.getState().selection,
  );
  if (!selectedIds || selectedIds.size < 2) return;
  await alignSelection({ nodeIds: [...selectedIds] as NodeId[], axis, anchor });
}
