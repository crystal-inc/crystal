import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { hasComponent } from '@repo/engine/nodes';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import type { SceneGraph } from '@repo/engine/scene';
import {
  DEFAULT_LAYOUT_CONFIG,
  inferLayoutFromBounds,
  sortByPrimaryAxis,
} from '@repo/engine/layout';
import { wrapInFrame } from '@/features/editor/core/operations/wrapInFrame';
import { removeAutoLayoutFromFrame } from '@/features/editor/core/operations/removeAutoLayoutFromFrame';

/**
 * Figma-style Shift+A behavior:
 * - empty selection                → no-op
 * - single frame (has children)    → toggle auto-layout on/off in place
 * - single primitive               → wrap in new auto-layout frame
 * - multi-selection                → wrap in new auto-layout frame, direction
 *                                    and gap inferred from spatial arrangement
 *
 * Component instances are read-only — Shift+A on an instance is a no-op,
 * matching Figma.
 */
export function toggleAutoLayoutOnSelection(): void {
  const scene = useSceneStore.getState();
  const selection = useSelectionStore.getState();
  const graph = scene.graph;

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

    const wrapperId = wrapInFrame([onlyId]);
    if (!wrapperId) return;
    scene.updateComponent(wrapperId, 'children', { layout: { ...DEFAULT_LAYOUT_CONFIG } });
    selection.setSelection([wrapperId]);
    return;
  }

  const sortedIds = sortAndInfer(graph, topLevel);
  const wrapperId = wrapInFrame(sortedIds.ids);
  if (!wrapperId) return;
  scene.updateComponent(wrapperId, 'children', { layout: sortedIds.layout });
  selection.setSelection([wrapperId]);
}

function toggleOnFrame(nodeId: string, currentLayout: unknown): void {
  if (currentLayout) {
    removeAutoLayoutFromFrame(nodeId);
    return;
  }
  useSceneStore
    .getState()
    .updateComponent(nodeId, 'children', { layout: { ...DEFAULT_LAYOUT_CONFIG } });
}

/** Sort selected ids along the inferred primary axis and return the matching layout. */
function sortAndInfer(graph: SceneGraph, ids: string[]) {
  const bounds = ids.map((id) => getNodeWorldBounds(graph, id));
  const layout = inferLayoutFromBounds(bounds);
  const sorted = sortByPrimaryAxis(ids, (id) => getNodeWorldBounds(graph, id), layout.mode);
  return { ids: sorted, layout };
}
