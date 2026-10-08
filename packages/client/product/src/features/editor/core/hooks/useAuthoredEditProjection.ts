import { useMemo, useSyncExternalStore } from 'react';
import { createCacheScope } from '@repo/shared';
import { WorldTransformCache } from '@repo/engine/geometry';
import type { ResolvedSceneTarget, SceneGraphLike } from '@repo/engine/scene';
import {
  createEffectiveTransformFrame,
  getPreparedTranslationReadout,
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

export type AuthoredProjectionDependency = 'all' | 'except-position';

/** Overlay the active authored gesture on resolved canonical node targets. */
export function useAuthoredEditProjection(
  graph: SceneGraphLike | null,
  canonicalTargets: readonly ResolvedSceneTarget[],
  dependency: AuthoredProjectionDependency = 'all',
): readonly ResolvedSceneTarget[] {
  const readSnapshot = useMemo(
    () => () => {
      const presence = getSnapshot();
      if (!presence || presence.overrides.size === 0) return null;
      return dependency === 'except-position' &&
        getPreparedTranslationReadout(graph, presence)
        ? null
        : presence;
    },
    [graph, dependency],
  );
  // One subscribed graph owns one world cache. Source identity replaces the
  // owner; null frames clear it and unsubscription disposes it. This also keeps
  // a document switch with the same revision from reusing the previous graph.
  const cacheOwner = useMemo(() => {
    const create = () => {
      const scope = createCacheScope();
      const world = new WorldTransformCache();
      scope.own(() => world.dispose());
      return { scope, world };
    };
    let owned = create();
    return {
      subscribe: (notify: () => void) => {
        if (owned.scope.disposed) owned = create();
        const unsubscribe = subscribe(notify);
        return () => {
          unsubscribe();
          owned.scope.dispose();
        };
      },
      project: (presence: ReturnType<typeof getSnapshot>) => {
        if (!graph || !presence) {
          owned.world.clear();
          return canonicalTargets;
        }
        // React may read during StrictMode cleanup or before subscribing.
        const world = owned.scope.disposed
          ? new WorldTransformCache()
          : owned.world;
        try {
          const frame = createEffectiveTransformFrame(presence);
          return canonicalTargets.map((resolved) => {
            if (resolved.target.kind !== 'node') return resolved;
            const node = projectAuthoredEditNode(
              graph,
              world,
              resolved.node,
              presence,
              frame,
            );
            return node === resolved.node ? resolved : { ...resolved, node };
          });
        } finally {
          if (owned.scope.disposed) world.dispose();
        }
      },
    };
  }, [graph, canonicalTargets]);
  const authoredEdit = useSyncExternalStore(
    cacheOwner.subscribe,
    readSnapshot,
    getServerSnapshot,
  );

  return useMemo(
    () => cacheOwner.project(authoredEdit),
    [authoredEdit, cacheOwner],
  );
}
