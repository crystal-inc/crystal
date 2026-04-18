import { useSceneStore } from '../../stores/scene';
import { useWorkspaceStore } from '../../stores/workspace';
import { bindVariable } from './bindVariable';
import { unbindVariable } from './unbindVariable';
import { writeResolvedValue, bindingTargetKey, type BindingTarget } from '@repo/engine/variables';

/**
 * Bind a variable to a node property: create binding + resolve + apply value + sync store.
 * This is the UI-level operation that property sections should call.
 */
export function applyVariableBinding(
  nodeId: string,
  target: BindingTarget,
  variablePath: string,
  subField?: string,
): void {
  const graph = useSceneStore.getState().graph;
  const variableStore = useWorkspaceStore.getState().workspace?.variableStore;

  // 1. Create the binding on the node
  bindVariable(graph, nodeId, target, variablePath, subField);

  // 2. Resolve variable and write value to the property
  if (variableStore) {
    const resolved = variableStore.resolve(variablePath);
    if (resolved !== undefined) {
      writeResolvedValue(graph, nodeId, target, resolved);
    }
  }

  // 3. Sync scene store so React property hooks re-render
  useSceneStore.setState({ version: graph.getVersion() });
}

/**
 * Remove a variable binding from a node property + sync store.
 */
export function removeVariableBinding(
  nodeId: string,
  target: BindingTarget,
): void {
  const graph = useSceneStore.getState().graph;
  unbindVariable(graph, nodeId, bindingTargetKey(target));

  // Sync scene store so React property hooks re-render
  useSceneStore.setState({ version: graph.getVersion() });
}
