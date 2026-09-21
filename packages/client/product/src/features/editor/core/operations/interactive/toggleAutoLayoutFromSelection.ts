import { nodeSceneTargets } from '@repo/engine/scene';
import type { NodeId } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { toggleAutoLayout } from '@/features/editor/core/operations/toggleAutoLayout';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/**
 * Interactive toggle for callers that explicitly request toggling. Reads from
 * the selection store and delegates to the canonical `toggleAutoLayout` surface
 * op (which handles all the
 * per-cardinality branching). Updates the selection to the resulting frame(s).
 *
 * For programmatic use (AI bridge, tests), call `toggleAutoLayout({ nodeIds })`
 * directly — or `applyAutoLayout` / `removeAutoLayout` for pure intent without
 * toggling. The canonical op wraps itself in one labeled workspace action so the resulting
 * mutation lands as a single undo entry.
 */
export async function toggleAutoLayoutFromSelection(): Promise<void> {
  const { selection, setSelection } = useSelectionStore.getState();
  const selectedIds = eligibleSceneSelectionNodeIds(selection);
  if (!selectedIds || selectedIds.size === 0) return;

  const result = await toggleAutoLayout({
    nodeIds: [...selectedIds] as NodeId[],
  });
  if (result.ok && result.data!.frameIds.length > 0) {
    setSelection(nodeSceneTargets(result.data!.frameIds));
  }
}
