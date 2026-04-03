import { hasComponent } from '@repo/engine/nodes';
import { deepCloneSubtree } from '@repo/engine/scene';
import { getWorldTransform } from '@repo/engine/geometry';
import type { EngineContext } from '../../core/EnginePlugin';

/**
 * Duplicate a node for alt+drag. Components create instances of the component
 * set; regular nodes are deep-cloned at the same position. Returns the new node
 * ID to drag, or null if duplication was not possible.
 */
export function duplicateForDrag(context: EngineContext, nodeId: string): string | null {
  const graph = context.state.getGraph();
  const node = graph.getNode(nodeId);
  if (!node) return null;

  // Component → create an instance of the component set
  if (hasComponent(node, 'component')) {
    const parent = graph.getParent(nodeId);
    if (parent && hasComponent(parent, 'componentSet')) {
      const componentWorldPos = getWorldTransform(graph, nodeId);
      context.state.createInstance(parent.id, { x: componentWorldPos.x, y: componentWorldPos.y });
      const { selectedIds } = context.state.getSelection();
      return [...selectedIds][0] ?? null;
    }
    return null;
  }

  // Regular node → deep clone at same position
  const clones = deepCloneSubtree(graph, nodeId);
  if (clones.length === 0) return null;

  const parentId = node.parentId;
  context.state.addNode(clones[0]!, parentId);
  for (let i = 1; i < clones.length; i++) {
    context.state.addNode(clones[i]!, clones[i]!.parentId);
  }

  context.state.select([clones[0]!.id]);
  return clones[0]!.id;
}
