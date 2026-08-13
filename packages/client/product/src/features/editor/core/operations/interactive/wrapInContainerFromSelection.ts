import { nodeSceneTarget } from '@repo/engine/scene';
import type { NodeId } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { wrapInContainer } from '@/features/editor/core/operations/wrapInContainer';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/**
 * Interactive "Wrap in frame / section / group" behavior — reads from the
 * selection store and delegates to the canonical wrapInContainer op, then sets
 * selection to the new container. The canonical op wraps itself in one labeled workspace action
 * so the resulting mutation lands as a single undo entry. `'group'` is the
 * Cmd+G path (WRAP, not an in-place type conversion).
 */
export async function wrapInContainerFromSelection(
  type: 'frame' | 'section' | 'group' = 'frame',
): Promise<void> {
  const { selection, setSelection } = useSelectionStore.getState();
  const selectedIds = eligibleSceneSelectionNodeIds(selection);
  if (!selectedIds || selectedIds.size === 0) return;

  const result = await wrapInContainer({
    nodeIds: [...selectedIds] as NodeId[],
    type,
  });
  if (result.ok) {
    setSelection([nodeSceneTarget(result.data!.containerId)]);
  }
}
