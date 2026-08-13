import { nodeSceneTargets } from '@repo/engine/scene';
import type { NodeId } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { unwrapContainer } from '@/features/editor/core/operations/unwrapContainer';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/**
 * Interactive Cmd+Backspace behavior — reads from the selection store and
 * delegates to the canonical unwrapContainer op, then sets selection to the
 * promoted children. The canonical op wraps itself in one labeled workspace action so the
 * resulting mutation lands as a single undo entry.
 */
export async function unwrapContainerFromSelection(): Promise<void> {
  const { selection, setSelection } = useSelectionStore.getState();
  const selectedIds = eligibleSceneSelectionNodeIds(selection);
  if (!selectedIds || selectedIds.size === 0) return;

  const result = await unwrapContainer({
    nodeIds: [...selectedIds] as NodeId[],
  });
  if (result.ok && result.data!.childIds.length > 0) {
    setSelection(nodeSceneTargets(result.data!.childIds));
  }
}
