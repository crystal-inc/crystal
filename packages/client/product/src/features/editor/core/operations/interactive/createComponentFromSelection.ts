import type { OperationResult } from '@repo/workspace/operations';
import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';
import type { SceneSelection } from '../../selection/sceneSelection';
import type { NodeId } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/**
 * Interactive ⌥⌘K behavior — reads from the selection store and delegates to
 * the canonical createComponent op. For programmatic use (AI bridge, tests),
 * call createComponent({ nodeIds }) directly.
 */
export async function createComponentFromSelection(
  context?: WorkspaceSceneContext,
  selection: SceneSelection = useSelectionStore.getState().selection,
): Promise<OperationResult<{ setId: NodeId; variantIds: NodeId[] }>> {
  const selectedIds = eligibleSceneSelectionNodeIds(selection);
  const sel = selectedIds ? [...selectedIds] : [];
  if (sel.length === 0) {
    return {
      ok: false,
      error: { code: 'no-selection', message: 'no nodes selected' },
    };
  }
  return createComponent({ nodeIds: sel as NodeId[] }, context);
}
