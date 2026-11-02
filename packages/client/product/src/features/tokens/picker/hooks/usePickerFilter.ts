import { useMemo, useState } from 'react';
import {
  asTokenResolutionContext,
  bindingTargetKey,
} from '@repo/engine/tokens';
import type { SceneTarget } from '@repo/engine/scene';
import { useTokenResolutionSnapshot } from '@/features/editor/core/tokens/useTokenResolutionSnapshot';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { buildPickerGroups, type PickerAccepts } from '../domain/pickerGroups';

export function usePickerFilter(
  accepts: PickerAccepts,
  sceneTarget?: SceneTarget,
) {
  const doc = useWorkspaceDoc();
  const snapshot = useTokenResolutionSnapshot(sceneTarget);
  const [search, setSearch] = useState('');
  const acceptsKey =
    accepts.kind === 'binding'
      ? bindingTargetKey(accepts.target)
      : `${accepts.kind}:${accepts.property}`;

  const filtered = useMemo(() => {
    if (!snapshot) return { groups: [], context: undefined };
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
    // `acceptsKey` represents the freshly allocated picker contract.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, snapshot, search, acceptsKey]);

  return { ...filtered, search, setSearch };
}
