import { hasComponent } from '@repo/engine/nodes';
import { deepCloneSubtree } from '@repo/engine/scene';
import { getWorldTransform } from '@repo/engine/geometry';
import type { EngineContext } from '../../core/EnginePlugin';

/**
 * Duplicate a node for alt+drag.
 * Variant (component inside set) → creates an instance.
 * ComponentSet or regular nodes → deep clone.
 * Returns the new node ID to drag, or null if duplication was not possible.
 */
export function duplicateForDrag(context: EngineContext, nodeId: string): string | null {
  const graph = context.state.getGraph();
  const node = graph.getNode(nodeId);
  if (!node) return null;

  // Variant (component inside a set) → create instance with this variant active
  if (hasComponent(node, 'component') && !hasComponent(node, 'componentSet')) {
    const parent = graph.getParent(nodeId);
    if (parent && hasComponent(parent, 'componentSet')) {
      const worldPos = getWorldTransform(graph, parent.id);
      context.state.createInstance(parent.id, { x: worldPos.x + 20, y: worldPos.y + 20 }, nodeId);
      const { selectedIds } = context.state.getSelection();
      return [...selectedIds][0] ?? null;
    }
  }

  // ComponentSet or regular node → deep clone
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
