import type { NodeId } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { unwrapContainer } from '@/features/editor/core/operations/unwrapContainer';
import {
  nodeSceneTargets,
  sceneSelectionNodeIds,
} from '@/features/editor/core/selection/sceneSelection';

/**
 * Interactive Cmd+Backspace behavior — reads from the selection store and
 * delegates to the canonical unwrapContainer op, then sets selection to the
 * promoted children. The canonical op wraps itself in one labeled workspace action so the
 * resulting mutation lands as a single undo entry.
 */
export async function unwrapContainerFromSelection(): Promise<void> {
  const { selection, setSelection } = useSelectionStore.getState();
  const selectedIds = sceneSelectionNodeIds(selection);
  if (selectedIds.size === 0) return;

  const result = await unwrapContainer({ nodeIds: [...selectedIds] as NodeId[] });
  if (result.ok && result.data!.childIds.length > 0) {
    setSelection(nodeSceneTargets(result.data!.childIds));
  }
}
