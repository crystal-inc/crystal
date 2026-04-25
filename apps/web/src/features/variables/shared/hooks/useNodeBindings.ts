import { useMemo } from 'react';
import { useSceneNode } from '@/features/editor/core/stores/scene';
import type { VariableBinding } from '@repo/engine/nodes';
import { bindingTargetKey, type BindingTarget } from '@repo/engine/variables';

/**
 * Returns the variable bindings for a node. Subscribes directly to the
 * SceneGraph node — fires only on this node's changes.
 */
export function useNodeBindings(nodeId: string): Record<string, VariableBinding> {
  const node = useSceneNode(nodeId);
  return useMemo(
    () => node?.components.variableBindings?.bindings ?? {},
    [node],
  );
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
