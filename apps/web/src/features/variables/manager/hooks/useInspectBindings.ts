import { useMemo } from 'react';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useVariableSets } from '@/features/variables/shared/hooks';
import { targetKeyToLabel } from '@/features/variables/shared/domain/format';

export interface InspectBinding {
  nodeId: string;
  nodeName: string;
  targetKey: string;
  targetLabel: string;
  variablePath: string;
  setId: string | undefined;
}

export function useInspectBindings(
  selectedIds: Set<string>,
  deep: boolean,
): InspectBinding[] {
  const sceneVersion = useSceneStore((s) => s.graph.getVersion());
  const sets = useVariableSets();

  return useMemo(() => {
    if (selectedIds.size === 0) return [];

    const { getNode, getDescendants } = useSceneStore.getState();
    const result: InspectBinding[] = [];

    const nodeIds: string[] = [];
    for (const id of selectedIds) {
      nodeIds.push(id);
      if (deep) {
        const descendants = getDescendants(id);
        for (const d of descendants) nodeIds.push(d.id);
      }
    }

    for (const nid of nodeIds) {
      const node = getNode(nid);
      if (!node?.components.variableBindings) continue;

      const bindings = node.components.variableBindings.bindings;
      for (const [targetKey, binding] of Object.entries(bindings)) {
        let setId: string | undefined;
        for (const [sid, set] of sets) {
          if (binding.variablePath in set.variables) {
            setId = sid;
            break;
          }
        }

        result.push({
          nodeId: nid,
          nodeName: node.name,
          targetKey,
          targetLabel: targetKeyToLabel(targetKey),
          variablePath: binding.variablePath,
          setId,
        });
      }
    }

    return result;
  }, [selectedIds, deep, sceneVersion, sets]);
}
