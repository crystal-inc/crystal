import { useMemo } from 'react';
import { useSceneNode } from '@/features/editor/core/hooks/useCanvasSceneNodes';
import type { ValueSource } from '@repo/engine/nodes';

/**
 * Returns the value sources for a node, keyed by binding-target key. A
 * token binding is the entry whose `source` is a pure braced reference
 * (`asPureReference(entry.source)` yields the path). Subscribes directly to
 * the SceneGraph node — fires only on this node's changes.
 */
export function useNodeValueSources(
  nodeId: string,
): Record<string, ValueSource> {
  const node = useSceneNode(nodeId);
  return useMemo(() => node?.components.valueSources?.sources ?? {}, [node]);
}
