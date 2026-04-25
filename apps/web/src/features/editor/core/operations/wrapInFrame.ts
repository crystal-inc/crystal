import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { createNode } from '@repo/engine/nodes';
import { computeCombinedBounds, getWorldTransform, getParentWorldOffset } from '@repo/engine/geometry';

/**
 * Wraps the given top-level nodes in a new transparent frame placed at their
 * combined bounding box. The wrapper becomes a sibling of the first node's
 * parent, and every wrapped node is reparented into it with local coordinates
 * recomputed so their on-screen positions stay identical.
 *
 * Use this whenever a scene operation needs to group nodes under a fresh
 * container frame — createComponent, future "Group selection", future
 * "Frame selection", etc.
 *
 * Returns the new wrapper's id, or `null` if `nodeIds` is empty.
 *
 * Notes:
 * - `computeCombinedBounds` returns world-space coords, so they're converted
 *   to the parent's local space before being applied to the wrapper. Without
 *   this the wrapper would be misplaced whenever the parent frame isn't at
 *   the origin.
 * - Goes through the Zustand store (`scene.addNode`, `scene.moveNode`, …)
 *   rather than mutating the graph directly, so React subscribers see the
 *   changes and re-render.
 */
export function wrapInFrame(nodeIds: string[]): string | null {
  if (nodeIds.length === 0) return null;

  const scene = useSceneStore.getState();
  const graph = requireGraph();

  const bounds = computeCombinedBounds(graph, new Set(nodeIds));
  const parentId = graph.getNode(nodeIds[0]!)?.parentId ?? null;
  const parentOffset = getParentWorldOffset(graph, parentId);

  const wrapper = createNode('frame', {
    x: bounds.x - parentOffset.x,
    y: bounds.y - parentOffset.y,
    width: bounds.width,
    height: bounds.height,
  }, { fills: { fills: [] } });
  scene.addNode(wrapper, parentId);

  for (const id of nodeIds) {
    const world = getWorldTransform(graph, id);
    scene.moveNode(id, wrapper.id);
    scene.updateComponent(id, 'transform', {
      x: world.x - bounds.x,
      y: world.y - bounds.y,
    });
  }

  return wrapper.id;
}
