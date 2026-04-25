import { requireGraph } from '../../stores/scene';
import { getCurrentDoc } from '../../engine/currentDoc';
import { bindVariable } from './bindVariable';
import { unbindVariable } from './unbindVariable';
import { writeResolvedValue, bindingTargetKey, type BindingTarget } from '@repo/engine/variables';

/**
 * Bind a variable to a node property: create binding + resolve + apply value.
 *
 * Scene-store version updates are handled by `attachSceneGraph`'s
 * `subscribeAll` listener, which fires after the Yjs observer commits the
 * batch. Calling `setState({ version: graph.getVersion() })` here would set
 * the OLD version (we are still inside the transact, version hasn't
 * bumped yet) and is a no-op at best, source-of-confusion at worst.
 */
export function applyVariableBinding(
  nodeId: string,
  target: BindingTarget,
  variablePath: string,
  subField?: string,
): void {
  const graph = requireGraph();
  const doc = getCurrentDoc();
  const variableStore = doc?.variableStore;

  bindVariable(graph, nodeId, target, variablePath, subField);

  if (variableStore) {
    const resolved = variableStore.resolve(variablePath);
    if (resolved !== undefined) {
      writeResolvedValue(graph, nodeId, target, resolved);
    }
  }
}

/** Remove a variable binding from a node property. See note on
 *  `applyVariableBinding` re: scene-store version updates. */
export function removeVariableBinding(
  nodeId: string,
  target: BindingTarget,
): void {
  const graph = requireGraph();
  unbindVariable(graph, nodeId, bindingTargetKey(target));
}
