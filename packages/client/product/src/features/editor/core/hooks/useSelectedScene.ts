import { useMemo } from 'react';
import { useSceneNodes, useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectedIds } from './useSelection';

/** One coherent reactive snapshot of the current scene selection. */
export function useSelectedScene() {
  const selectedIds = useSelectedIds();
  const ids = useMemo(() => [...selectedIds], [selectedIds]);
  const nodes = useSceneNodes(ids);
  const graph = useSceneStore((state) => state.graph);
  return { ids, nodes, graph } as const;
}
