import { useMemo, useState } from 'react';
import {
  asTokenResolutionContext,
  bindingTargetKey,
} from '@repo/engine/tokens';
import type { SceneTarget } from '@repo/engine/scene';
import { getNodeAwareResolutionSnapshot } from '@repo/workspace';
import { useTokenVersion } from '@/features/editor/core/tokens';
import {
  useScenePageId,
  useSceneWithVersion,
} from '@/features/editor/core/hooks';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { buildPickerGroups, type PickerAccepts } from '../domain/pickerGroups';

export function usePickerFilter(
  accepts: PickerAccepts,
  sceneTarget?: SceneTarget,
) {
  const doc = useWorkspaceDoc();
  const pageId = useScenePageId();
  const tokenVersion = useTokenVersion();
  const { version: sceneVersion } = useSceneWithVersion();
  const [search, setSearch] = useState('');
  const acceptsKey =
    accepts.kind === 'binding'
      ? bindingTargetKey(accepts.target)
      : `${accepts.kind}:${accepts.property}`;

  const filtered = useMemo(() => {
    if (sceneTarget && !pageId) return { groups: [], context: undefined };
    const snapshot =
      sceneTarget && pageId
        ? getNodeAwareResolutionSnapshot(doc, pageId, sceneTarget)
        : doc.tokenStore.getResolutionSnapshot();
    const sets = doc.tokenStore.getSets();
    const groups = buildPickerGroups({
      accepts,
      query: search,
      sets: doc.tokenStore.getSetOrder().flatMap((id) => {
        const set = sets.get(id);
        return set ? [{ id, name: set.name }] : [];
      }),
      flatContext: snapshot.flatContext,
      enabledPaths: snapshot.enabledPaths,
    });
    return {
      groups,
      context: asTokenResolutionContext(
        snapshot.flatContext,
        doc.tokenStore.getBaseFontSize(),
      ),
    };
    // Store versions intentionally invalidate reads from stable doc/graph refs;
    // `acceptsKey` stands in for the freshly allocated `accepts` object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    doc,
    pageId,
    sceneTarget,
    sceneVersion,
    search,
    acceptsKey,
    tokenVersion,
  ]);

  return { ...filtered, search, setSearch };
}
