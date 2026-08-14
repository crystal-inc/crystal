import { useMemo, useSyncExternalStore } from 'react';
import { WorldTransformCache } from '@repo/engine/geometry';
import type { ResolvedSceneTarget, SceneGraphLike } from '@repo/engine/scene';
import {
  createEffectiveTransformFrame,
  getActiveAuthoredEditProjection,
  projectAuthoredEditNode,
  subscribeActiveAuthoredEditProjection,
} from '@repo/renderer';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';

const subscribe = (notify: () => void) =>
  subscribeActiveAuthoredEditProjection(presenceProvider, notify);
const getSnapshot = () => getActiveAuthoredEditProjection(presenceProvider);
const getServerSnapshot = () => null;
const getIsAuthoredCreationActiveSnapshot = () =>
  getActiveAuthoredEditProjection(presenceProvider)?.kind === 'creation';
const getIsAuthoredCreationActiveServerSnapshot = () => false;

/** Subscribe to the current local authored-node gesture projection. */
export function useActiveAuthoredEditProjection() {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** Subscribe only to whether the active authored gesture is creation. */
export function useIsAuthoredCreationActive(): boolean {
  return useSyncExternalStore(
    subscribe,
    getIsAuthoredCreationActiveSnapshot,
    getIsAuthoredCreationActiveServerSnapshot,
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
