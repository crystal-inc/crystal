import { useMemo, useSyncExternalStore } from 'react';
import { createCacheScope } from '@repo/shared';
import type { SceneGraph, SceneTarget } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import type { AuthoredProjectionDependency } from '@/features/editor/core/hooks/useAuthoredEditProjection';

/** Query-owned scalar classification, valid until canonical non-position epoch
 * or address/graph/doc replacement. Capacity one result, no retained node list;
 * subscribe cleanup disposes it, StrictMode replay recreates the scope. */
export function useSceneTargetRevision(
  doc: WorkspaceDoc,
  graph: SceneGraph | null,
  targets: readonly SceneTarget[],
  key: string,
  dependency: AuthoredProjectionDependency,
) {
  const owner = useMemo(() => {
    const create = () => {
      const scope = createCacheScope();
      const classification = scope.slot<{
        revision: number;
        ordinary: boolean;
      } | null>(null);
      return { scope, classification, subscribers: 0 };
    };
    let owned = create();
    const ordinary = (lease = owned) => {
      const { scope, classification } = lease;
      if (!graph) return false;
      const revision = graph.getNonPositionVersion();
      if (classification.current?.revision === revision)
        return classification.current.ordinary;
      const value = targets.every((target) => {
        if (target.kind !== 'node') return false;
        const node = graph.getNode(target.nodeId);
        if (!node) return false;
        const c = node.components;
        return (
          !c.instance &&
          !c.instanceOverrides &&
          !c.componentSet &&
          !c.componentVariant &&
          !c.componentLayer &&
          !c.componentPropertyRefs
        );
      });
      if (!scope.disposed)
        classification.current = { revision, ordinary: value };
      return value;
    };
    const read = () => {
      if (!graph) return 'none';
      const plain = ordinary();
      return dependency === 'except-position' &&
        plain &&
        graph.hasCompleteShadowProjection()
        ? 'presentation:' + graph.getNonPositionVersion()
        : 'full:' +
            graph.getVersion() +
            ':' +
            (plain ? 0 : doc.componentRegistry.getRevision());
    };
    return {
      read,
      subscribe: (notify: () => void) => {
        if (owned.scope.disposed) owned = create();
        const lease = owned;
        const resources = createCacheScope();
        let indexResources: ReturnType<typeof createCacheScope> | null = null;
        let active = true;
        lease.subscribers++;
        // Registered first, so the shared scope releases the cache generation
        // after every foreign subscription, even when a cleanup throws.
        resources.own(() => {
          if (--lease.subscribers === 0) lease.scope.dispose();
        });
        const release = () => {
          if (!active) return;
          active = false;
          resources.dispose();
        };
        const fail = (error: unknown): never => {
          release();
          throw error;
        };
        const own = (
          scope: ReturnType<typeof createCacheScope>,
          stop: () => void,
        ) => {
          if (scope.disposed) stop();
          else scope.own(stop);
        };
        const notifyCurrent = () => {
          if (active && !lease.scope.disposed) notify();
        };
        const bindIndex = () => {
          if (!active || lease.scope.disposed) return;
          if (ordinary(lease)) {
            const previous = indexResources;
            indexResources = null;
            previous?.dispose();
          } else if (!indexResources) {
            const current = createCacheScope();
            indexResources = current;
            own(
              current,
              doc.componentRegistry.subscribeComponentIndex(() => {
                if (!current.disposed) notifyCurrent();
              }),
            );
          }
        };
        resources.own(() => {
          const current = indexResources;
          indexResources = null;
          current?.dispose();
        });
        try {
          bindIndex();
          if (graph)
            own(
              resources,
              graph.subscribeAll(() => {
                if (!active || lease.scope.disposed) return;
                try {
                  bindIndex();
                  notifyCurrent();
                } catch (error) {
                  fail(error);
                }
              }),
            );
        } catch (error) {
          fail(error);
        }
        return release;
      },
    };
    // key is the immutable ordered address proxy, including layer paths.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, graph, key, dependency]);
  return useSyncExternalStore(owner.subscribe, owner.read, owner.read);
}
