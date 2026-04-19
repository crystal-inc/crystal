import { useMemo } from 'react';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import type { VariableBinding } from '@repo/engine/nodes';
import { bindingTargetKey, type BindingTarget } from '@repo/engine/variables';

/**
 * Returns the variable bindings for a node.
 * Subscribes to per-node version for surgical re-renders.
 */
export function useNodeBindings(nodeId: string): Record<string, VariableBinding> {
  const nodeVersion = useSceneStore((s) => s.getNodeVersion(nodeId));
  return useMemo(() => {
    const node = useSceneStore.getState().graph.getNode(nodeId);
    return node?.components.variableBindings?.bindings ?? {};
  }, [nodeId, nodeVersion]);
}

/**
 * Get the binding for a specific target on a node.
 */
export function getBindingForTarget(
  bindings: Record<string, VariableBinding>,
  target: BindingTarget,
): VariableBinding | undefined {
  return bindings[bindingTargetKey(target)];
}
