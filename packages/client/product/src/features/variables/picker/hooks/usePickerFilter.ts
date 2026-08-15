import { useMemo, useState } from 'react';
import { useVariableVersion } from '@/features/editor/core/variables';
import { canBindVariable, type BindingTarget } from '@repo/engine/variables';
import type { SceneTarget } from '@repo/engine/scene';
import { getNodeAwareResolutionSnapshot } from '@repo/workspace';
import { useScenePageId } from '@/features/editor/core/hooks';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { FilteredVariableGroup } from '../../shared/types';

export function usePickerFilter(target: BindingTarget, sceneTarget?: SceneTarget) {
  const doc = useWorkspaceDoc();
  const pageId = useScenePageId();
  const variableVersion = useVariableVersion();
  const sceneVersion = useSceneStore((state) => state.version);
  const [search, setSearch] = useState('');

  const groups = useMemo(() => {
    if (sceneTarget && !pageId) return [];
    const snapshot = sceneTarget && pageId
      ? getNodeAwareResolutionSnapshot(doc, pageId, sceneTarget)
      : doc.variableStore.getResolutionSnapshot();
    const sets = doc.variableStore.getSets();
    const result: FilteredVariableGroup[] = [];
    const q = search.toLowerCase();

    for (const setId of doc.variableStore.getSetOrder()) {
      const set = sets.get(setId);
      if (!set) continue;
      const variables: FilteredVariableGroup['variables'] = [];
      for (const [key, variable] of snapshot.flatContext) {
        if (variable.setId !== setId || !snapshot.enabledPaths.has(key)) continue;
        if (!canBindVariable(variable, target)) continue;
        if (q && !key.toLowerCase().includes(q)) continue;
        variables.push({ path: key, variable });
      }
      if (variables.length > 0) {
        result.push({ setId, setName: set.name, variables });
      }
    }
    return result;
    // Store versions intentionally invalidate reads from stable doc/graph refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, pageId, sceneTarget, sceneVersion, search, target, variableVersion]);

  return { groups, search, setSearch };
}
