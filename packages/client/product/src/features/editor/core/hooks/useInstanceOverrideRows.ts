import type { BaseNode } from '@repo/engine/nodes';
import {
  listInstanceOverrides,
  mergeInstanceOverrides,
  type InstanceOverrideRow,
} from '@repo/engine/scene';
import { useSceneNodes, useSceneStore } from '@/features/editor/core/stores/scene';

function relatedNodeIds(nodes: readonly BaseNode[]): readonly string[] {
  return nodes.flatMap((node) => {
    const instance = node.components.instance;
    return instance ? [instance.activeVariantId, instance.mainComponentId] : [];
  });
}

/** Reactive override rows for exactly the instances an instance menu owns. */
export function useInstanceOverrideRows(
  instanceIds: readonly string[],
): readonly InstanceOverrideRow[] {
  // Subscribe to both sides of every comparison: resetting touches the
  // instance, while variant edits and component-property renames can change a
  // row without touching that instance.
  const nodes = useSceneNodes(instanceIds);
  useSceneNodes(relatedNodeIds(nodes));
  // Graph identity changes on a page switch; row calculation itself stays in
  // this domain hook rather than leaking store reads into the UI provider.
  const graph = useSceneStore((state) => state.graph);

  return graph === null
    ? []
    : mergeInstanceOverrides(nodes.map((node) => listInstanceOverrides(graph, node)));
}
