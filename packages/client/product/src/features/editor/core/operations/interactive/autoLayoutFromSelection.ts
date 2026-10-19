import { nodeSceneTargets } from '@repo/engine/scene';
import type { NodeId } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import {
  eligibleSceneSelectionNodeIds,
  sceneSelectionNodeIds,
} from '@/features/editor/core/selection/sceneSelection';
import { autoLayoutSelectionAction } from '../autoLayoutSelectionAction';
import { applyAutoLayout } from '../applyAutoLayout';
import { removeAutoLayout } from '../removeAutoLayout';

/** Shift+A always adds: an existing Auto Layout gets a new outer frame. */
export async function addAutoLayoutFromSelection(): Promise<void> {
  const { selection, setSelection } = useSelectionStore.getState();
  const selectedIds = sceneSelectionNodeIds(selection);
  const graph = useSceneStore.getState().graph;
  if (!graph || !selectedIds) return;
  const nodeIds = [...selectedIds] as NodeId[];
  if (autoLayoutSelectionAction(graph, nodeIds) === null) return;

  const result = await applyAutoLayout({
    nodeIds,
    wrapExistingAutoLayout: true,
  });
  if (result.ok && result.data!.frameIds.length > 0) {
    setSelection(nodeSceneTargets(result.data!.frameIds));
  }
}

/** Option+Shift+A removes layout only when the whole selection has it. */
export async function removeAutoLayoutFromSelection(): Promise<void> {
  const { selection, setSelection } = useSelectionStore.getState();
  const selectedIds = eligibleSceneSelectionNodeIds(selection);
  const graph = useSceneStore.getState().graph;
  if (!graph || !selectedIds) return;
  const nodeIds = [...selectedIds] as NodeId[];
  if (autoLayoutSelectionAction(graph, nodeIds) !== 'remove') return;

  const result = await removeAutoLayout({ nodeIds });
  if (result.ok && result.data!.frameIds.length > 0) {
    setSelection(nodeSceneTargets(result.data!.frameIds));
  }
}
