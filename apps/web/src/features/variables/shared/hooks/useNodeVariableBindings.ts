import { useMemo } from 'react';
import { useSceneNode } from '@/features/editor/core/stores/scene';
import type { ValueSource } from '@repo/engine/nodes';

/**
 * Returns the value sources for a node, keyed by binding-target key. A
 * variable binding is the entry whose `source` is a pure braced reference
 * (`asPureReference(entry.source)` yields the path). Subscribes directly to
 * the SceneGraph node — fires only on this node's changes.
 */
export function useNodeVariableBindings(nodeId: string): Record<string, ValueSource> {
  const node = useSceneNode(nodeId);
  return useMemo(
    () => node?.components.valueSources?.sources ?? {},
    [node],
  );
}
