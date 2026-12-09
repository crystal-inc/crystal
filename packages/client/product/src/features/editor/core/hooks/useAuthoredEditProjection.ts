import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { createCacheScope } from '@repo/shared';
import {
  concatAffine,
  IDENTITY_AFFINE,
  nodeLocalAffine,
  WorldTransformCache,
} from '@repo/engine/geometry';
import type { ResolvedSceneTarget, SceneGraphLike } from '@repo/engine/scene';
import {
  createEffectiveTransformFrame,
  getPreparedTranslationReadout,
  getActiveAuthoredEditProjection,
  projectAuthoredEditNode,
  resolveEffectiveWorldAffine,
  subscribeActiveAuthoredEditProjection,
} from '@repo/renderer';
import { useWorkspacePresence } from '../workspace/collaboration/useWorkspacePresence';

const getServerSnapshot = () => null;

/** Subscribe to the current local authored-node gesture projection. */
export function useActiveAuthoredEditProjection(
  override?: import('@repo/renderer').PresenceProvider,
  enabled = true,
) {
  const viewPresence = useWorkspacePresence();
  const presence = override ?? viewPresence;
  return useSyncExternalStore(
    useCallback(
      (notify) => subscribeActiveAuthoredEditProjection(presence, notify),
      [presence],
    ),
    useCallback(
      () => (enabled ? getActiveAuthoredEditProjection(presence) : null),
      [presence, enabled],
    ),
    getServerSnapshot,
  );
}

/** Subscribe only to whether the active authored gesture is creation. */
export function useIsAuthoredCreationActive(
  presence?: import('@repo/renderer').PresenceProvider,
): boolean {
  const viewPresence = useWorkspacePresence();
  const owner = presence ?? viewPresence;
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

export type AuthoredProjectionDependency = 'all' | 'except-position';

/** Overlay the active authored gesture on resolved canonical node targets. */
export function useAuthoredEditProjection(
  graph: SceneGraphLike | null,
  canonicalTargets: readonly ResolvedSceneTarget[],
  dependency: AuthoredProjectionDependency = 'all',
): readonly ResolvedSceneTarget[] {
  const owner = useWorkspacePresence();
  const getSnapshot = useCallback(
    () => getActiveAuthoredEditProjection(owner),
    [owner],
  );
  const subscribe = useCallback(
    (notify: () => void) =>
      subscribeActiveAuthoredEditProjection(owner, notify),
    [owner],
  );
  const readSnapshot = useMemo(
    () => () => {
      const presence = getSnapshot();
      if (!presence || presence.overrides.size === 0) return null;
      return dependency === 'except-position' &&
        getPreparedTranslationReadout(graph, presence)
        ? null
        : presence;
    },
    [graph, dependency, getSnapshot],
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
    const holder = { owned: create() };
    return {
      subscribe: (notify: () => void) => {
        if (holder.owned.scope.disposed) holder.owned = create();
        const lease = holder.owned;
        let released = false;
        let unsubscribe: () => void;
        try {
          unsubscribe = subscribe(() => {
            if (!released && !lease.scope.disposed) notify();
          });
        } catch (error) {
          released = true;
          lease.scope.dispose();
          throw error;
        }
        return () => {
          if (released) return;
          released = true;
          try {
            unsubscribe();
          } finally {
            lease.scope.dispose();
          }
        };
      },
      project: (presence: ReturnType<typeof getSnapshot>) => {
        if (!graph || !presence) {
          holder.owned.world.clear();
          return canonicalTargets;
        }
        // React may read during StrictMode cleanup or before subscribing.
        const world = holder.owned.scope.disposed
          ? new WorldTransformCache()
          : holder.owned.world;
        try {
          const frame = createEffectiveTransformFrame(presence);
          return canonicalTargets.map((resolved) => {
            if (resolved.target.kind !== 'node') return resolved;
            let node = projectAuthoredEditNode(
              graph,
              world,
              resolved.node,
              presence,
              frame,
            );
            const patch = presence.overrides.get(resolved.node.id)?.transform;
            if (patch) {
              const decoded = node.components.transform;
              const transform = { ...resolved.node.components.transform };
              if (presence.kind === 'drag') {
                // World X/Y are coupled by the inverse parent affine. Either world
                // coordinate can change both local coordinates; sizes remain inert.
                transform.x = decoded.x;
                transform.y = decoded.y;
              } else {
                // Local and hybrid box transports own only their supplied fields.
                // The decoder above still reads canonical geometry and parent offsets.
                for (const field of [
                  'x',
                  'y',
                  'width',
                  'height',
                  'rotation',
                ] as const) {
                  if (patch[field] !== undefined)
                    transform[field] = decoded[field];
                }
                if (patch.skew !== undefined) transform.skew = decoded.skew;
                if (patch.flipHorizontal !== undefined)
                  transform.flipHorizontal = decoded.flipHorizontal;
              }
              node = { ...node, components: { ...node.components, transform } };
            }
            return {
              ...resolved,
              node,
              // Compose the same local geometry returned above, including
              // untouched private dimensions retained by a sparse transport.
              worldAffine: concatAffine(
                node.parentId
                  ? resolveEffectiveWorldAffine(
                      graph,
                      world,
                      node.parentId,
                      frame,
                    )
                  : IDENTITY_AFFINE,
                nodeLocalAffine(node),
              ),
            };
          });
        } finally {
          if (holder.owned.scope.disposed) world.dispose();
        }
      },
    };
  }, [graph, canonicalTargets, subscribe]);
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
