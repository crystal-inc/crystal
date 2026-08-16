import { useMemo, useState } from 'react';
import { useTokenVersion } from '@/features/editor/core/variables';
import { canBindToken, type BindingTarget } from '@repo/engine/variables';
import type { SceneTarget } from '@repo/engine/scene';
import { getNodeAwareResolutionSnapshot } from '@repo/workspace';
import { useScenePageId } from '@/features/editor/core/hooks';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { FilteredTokenGroup } from '../../shared/types';

export function usePickerFilter(target: BindingTarget, sceneTarget?: SceneTarget) {
  const doc = useWorkspaceDoc();
  const pageId = useScenePageId();
  const tokenVersion = useTokenVersion();
  const sceneVersion = useSceneStore((state) => state.version);
  const [search, setSearch] = useState('');

  const groups = useMemo(() => {
    if (sceneTarget && !pageId) return [];
    const snapshot = sceneTarget && pageId
      ? getNodeAwareResolutionSnapshot(doc, pageId, sceneTarget)
      : doc.tokenStore.getResolutionSnapshot();
    const sets = doc.tokenStore.getSets();
    const result: FilteredTokenGroup[] = [];
    const q = search.toLowerCase();

    for (const setId of doc.tokenStore.getSetOrder()) {
      const set = sets.get(setId);
      if (!set) continue;
      const tokens: FilteredTokenGroup['tokens'] = [];
      for (const [key, token] of snapshot.flatContext) {
        if (token.setId !== setId || !snapshot.enabledPaths.has(key)) continue;
        if (!canBindToken(token, target)) continue;
        if (q && !key.toLowerCase().includes(q)) continue;
        tokens.push({ path: key, token });
      }
      if (tokens.length > 0) {
        result.push({ setId, setName: set.name, tokens });
      }
    }
    return result;
    // Store versions intentionally invalidate reads from stable doc/graph refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, pageId, sceneTarget, sceneVersion, search, target, tokenVersion]);

  return { groups, search, setSearch };
}
