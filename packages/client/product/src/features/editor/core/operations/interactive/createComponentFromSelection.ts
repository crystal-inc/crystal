import type { OperationResult } from '@repo/workspace/operations';
import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';
import type { SceneSelection } from '../../selection/sceneSelection';
import { nodeSceneTargets, type SceneTarget } from '@repo/engine/scene';
import type { NodeId } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/**
 * Interactive ⌥⌘K behavior — reads from the selection store, delegates to the
 * canonical createComponent op, then selects the variants it produced. A
 * selection that is not itself a frame gets WRAPPED in a new variant, so
 * leaving the selection where it was would leave the user on a layer inside
 * the component instead of on the component. For programmatic use (AI bridge,
 * tests), call createComponent({ nodeIds }) directly.
 */
export async function createComponentFromSelection(
  context?: WorkspaceSceneContext,
  selection: SceneSelection = useSelectionStore.getState().selection,
  setSelection: (targets: readonly SceneTarget[]) => void = (targets) =>
    useSelectionStore.getState().setSelection(targets),
): Promise<OperationResult<{ setId: NodeId; variantIds: NodeId[] }>> {
  const selectedIds = eligibleSceneSelectionNodeIds(selection);
  const sel = selectedIds ? [...selectedIds] : [];
  if (sel.length === 0) {
    return {
      ok: false,
      error: { code: 'no-selection', message: 'no nodes selected' },
    };
  }
  const result = await createComponent({ nodeIds: sel as NodeId[] }, context);
  if (result.ok && result.data && result.data.variantIds.length > 0) {
    setSelection(nodeSceneTargets(result.data.variantIds));
  }
  return result;
}
