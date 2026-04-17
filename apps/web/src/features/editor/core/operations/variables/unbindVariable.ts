import type { SceneGraph } from '@repo/engine/scene';
import { hasComponent } from '@repo/engine/nodes';

/**
 * Remove a variable binding from a node by its binding key.
 *
 * If no bindings remain after removal, the variableBindings component
 * is removed entirely from the node.
 */
export function unbindVariable(
  graph: SceneGraph,
  nodeId: string,
  bindingKey: string,
): void {
  const node = graph.getNode(nodeId);
  if (!node || !hasComponent(node, 'variableBindings')) return;

  const { [bindingKey]: _removed, ...rest } = node.components.variableBindings.bindings;

  if (Object.keys(rest).length === 0) {
    graph.removeComponent(nodeId, 'variableBindings');
  } else {
    graph.updateComponent(nodeId, 'variableBindings', { bindings: rest });
  }
}
