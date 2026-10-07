import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { WorldTransformCache } from '@repo/engine/geometry';
import type { ResolvedSceneTarget, SceneGraphLike } from '@repo/engine/scene';
import {
  createEffectiveTransformFrame,
  getActiveAuthoredEditProjection,
  projectAuthoredEditNode,
  subscribeActiveAuthoredEditProjection,
} from '@repo/renderer';
import { useOptionalCanvasSession } from '../workspace/CanvasSessionContext';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';

const getServerSnapshot = () => null;

/** Subscribe to the current local authored-node gesture projection. */
export function useActiveAuthoredEditProjection(
  override?: import('@repo/renderer').PresenceProvider,
) {
  const session = useOptionalCanvasSession();
  const presence = override ?? session?.presence ?? presenceProvider;
  return useSyncExternalStore(
    useCallback(
      (notify) => subscribeActiveAuthoredEditProjection(presence, notify),
      [presence],
    ),
    useCallback(() => getActiveAuthoredEditProjection(presence), [presence]),
    getServerSnapshot,
  );
}

/** Subscribe only to whether the active authored gesture is creation. */
export function useIsAuthoredCreationActive(
  presence?: import('@repo/renderer').PresenceProvider,
): boolean {
  const session = useOptionalCanvasSession();
  const owner = presence ?? session?.presence ?? presenceProvider;
  return useSyncExternalStore(
    useCallback(
      (notify) => subscribeActiveAuthoredEditProjection(owner, notify),
      [owner],
    ),
    useCallback(
      () => getActiveAuthoredEditProjection(owner)?.kind === 'creation',
      [owner],
    ),
    () => false,
  );
}

/** Overlay the active authored gesture on resolved canonical node targets. */
export function useAuthoredEditProjection(
  graph: SceneGraphLike | null,
  canonicalTargets: readonly ResolvedSceneTarget[],
): readonly ResolvedSceneTarget[] {
  const authoredEdit = useActiveAuthoredEditProjection();
  const worldTransformCache = useMemo(() => new WorldTransformCache(), []);

  return useMemo(() => {
    if (!graph || !authoredEdit) return canonicalTargets;
    const frame = createEffectiveTransformFrame(authoredEdit);
    return canonicalTargets.map((resolved) => {
      if (resolved.target.kind !== 'node') return resolved;
      const node = projectAuthoredEditNode(
        graph,
        worldTransformCache,
        resolved.node,
        authoredEdit,
        frame,
      );
      return node === resolved.node ? resolved : { ...resolved, node };
    });
  }, [authoredEdit, canonicalTargets, graph, worldTransformCache]);
}
