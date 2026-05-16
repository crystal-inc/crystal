import { requireGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { hasComponent } from '@repo/engine/nodes';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import {
  inferLayoutFromBounds,
  sortByPrimaryAxis,
} from '@repo/engine/layout';
import { wrapInFrame } from '@/features/editor/core/operations/wrapInFrame';
import { addAutoLayoutToFrame } from '@/features/editor/core/operations/addAutoLayoutToFrame';
import { removeAutoLayoutFromFrame } from '@/features/editor/core/operations/removeAutoLayoutFromFrame';

/**
 * Shift+A behavior:
 * - empty selection                → no-op
 * - single frame (has children)    → toggle auto-layout on/off in place
 * - single primitive               → wrap in new auto-layout frame
 * - multi-selection                → wrap in new auto-layout frame, direction
 *                                    and gap inferred from spatial arrangement
 *
 * Component instances are read-only — Shift+A on an instance is a no-op.
 */
export async function toggleAutoLayoutOnSelection(): Promise<void> {
  const selection = useSelectionStore.getState();
  const graph = requireGraph();

  const selectedIds = [...selection.selectedIds];
  if (selectedIds.length === 0) return;

  const topLevel = selectedIds.filter((id) => {
    const node = graph.getNode(id);
    if (!node || !node.parentId) return true;
    return !selection.selectedIds.has(node.parentId);
  });
  if (topLevel.length === 0) return;

  if (topLevel.length === 1) {
    const onlyId = topLevel[0]!;
    const node = graph.getNode(onlyId);
    if (!node) return;
    if (hasComponent(node, 'instance')) return;

    if (hasComponent(node, 'children')) {
      toggleOnFrame(onlyId, node.components.children.layout);
      return;
    }

    const wrapResult = await wrapInFrame({ nodeIds: [onlyId] });
    if (!wrapResult.ok) return;
    addAutoLayoutToFrame(wrapResult.data!.frameId);
    selection.setSelection([wrapResult.data!.frameId]);
    return;
  }

  const { ids, layout } = sortAndInfer(graph, topLevel);
  const wrapResult = await wrapInFrame({ nodeIds: ids });
  if (!wrapResult.ok) return;
  addAutoLayoutToFrame(wrapResult.data!.frameId, layout);
  selection.setSelection([wrapResult.data!.frameId]);
}

function toggleOnFrame(nodeId: string, currentLayout: unknown): void {
  if (currentLayout) {
    removeAutoLayoutFromFrame(nodeId);
    return;
  }
  addAutoLayoutToFrame(nodeId);
}

/** Sort selected ids along the inferred primary axis and return the matching layout. */
function sortAndInfer(graph: SceneGraphLike, ids: string[]) {
  const bounds = ids.map((id) => getNodeWorldBounds(graph, id));
  const layout = inferLayoutFromBounds(bounds);
  const sorted = sortByPrimaryAxis(ids, (id) => getNodeWorldBounds(graph, id), layout.mode);
  return { ids: sorted, layout };
}
