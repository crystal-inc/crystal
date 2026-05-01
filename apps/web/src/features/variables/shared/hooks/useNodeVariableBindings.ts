import { useMemo } from 'react';
import { useSceneNode } from '@/features/editor/core/stores/scene';
import type { VariableBinding } from '@repo/engine/nodes';

/**
 * Returns the variable bindings for a node. Subscribes directly to the
 * SceneGraph node — fires only on this node's changes.
 */
export function useNodeVariableBindings(nodeId: string): Record<string, VariableBinding> {
  const node = useSceneNode(nodeId);
  return useMemo(
    () => node?.components.variableBindings?.bindings ?? {},
    [node],
  );
}
