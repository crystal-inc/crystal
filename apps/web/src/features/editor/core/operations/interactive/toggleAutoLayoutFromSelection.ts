import type { NodeId } from '@repo/engine/nodes';
import type { OperationResult } from '@repo/workspace/surface';
import { hasComponent } from '@repo/engine/nodes';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import { inferLayoutFromBounds, sortByPrimaryAxis } from '@repo/engine/layout';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { wrapInAutoLayoutFrame } from '@/features/editor/core/operations/wrapInAutoLayoutFrame';
import { toggleAutoLayout } from '@/features/editor/core/operations/toggleAutoLayout';

/**
 * Interactive Shift+A behavior — reads from the selection store.
 * - empty selection                → no-op
 * - single frame (has children)    → toggle auto-layout on/off in place
 * - single primitive               → wrap in new auto-layout frame
 * - multi-selection                → wrap in new auto-layout frame, direction
 *                                    and gap inferred from spatial arrangement
 *
 * Component instances are read-only — Shift+A on an instance is a no-op.
 *
 * The wrap-then-add-auto-layout composition is delegated to the
 * `wrapInAutoLayoutFrame` surface op — both UI here and the AI bridge use it.
 */
export async function toggleAutoLayoutFromSelection(): Promise<OperationResult> {
  const selection = useSelectionStore.getState();
  const graph = requireGraph();

  const selectedIds = [...selection.selectedIds];
  if (selectedIds.length === 0) return { ok: true };

  const topLevel = selectedIds.filter((id) => {
    const node = graph.getNode(id);
    if (!node || !node.parentId) return true;
    return !selection.selectedIds.has(node.parentId);
  });
  if (topLevel.length === 0) return { ok: true };

  if (topLevel.length === 1) {
    const onlyId = topLevel[0]!;
    const node = graph.getNode(onlyId);
    if (!node) return { ok: true };
    if (hasComponent(node, 'instance')) return { ok: true };

    if (hasComponent(node, 'children')) {
      return toggleAutoLayout({ frameId: onlyId });
    }

    const result = await wrapInAutoLayoutFrame({ nodeIds: [onlyId as NodeId] });
    if (result.ok) selection.setSelection([result.data!.frameId]);
    return result.ok ? { ok: true } : result;
  }

  const { ids, layout } = sortAndInfer(graph, topLevel);
  const result = await wrapInAutoLayoutFrame({
    nodeIds: ids as NodeId[],
    config: layout as unknown as Record<string, unknown>,
  });
  if (result.ok) selection.setSelection([result.data!.frameId]);
  return result.ok ? { ok: true } : result;
}

/** Sort selected ids along the inferred primary axis and return the matching layout. */
function sortAndInfer(graph: SceneGraphLike, ids: string[]) {
  const bounds = ids.map((id) => getNodeWorldBounds(graph, id));
  const layout = inferLayoutFromBounds(bounds);
  const sorted = sortByPrimaryAxis(ids, (id) => getNodeWorldBounds(graph, id), layout.mode);
  return { ids: sorted, layout };
}
