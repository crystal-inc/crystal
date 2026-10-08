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
    let scope = createCacheScope();
    let classification = scope.slot<{
      revision: number;
      ordinary: boolean;
    } | null>(null);
    const ordinary = () => {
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
        if (scope.disposed) {
          scope = createCacheScope();
          classification = scope.slot(null);
        }
        let unsubscribeIndex: (() => void) | undefined;
        const bindIndex = () => {
          if (ordinary()) {
            unsubscribeIndex?.();
            unsubscribeIndex = undefined;
          } else if (!unsubscribeIndex)
            unsubscribeIndex =
              doc.componentRegistry.subscribeComponentIndex(notify);
        };
        bindIndex();
        const unsubscribeGraph = graph?.subscribeAll(() => {
          bindIndex();
          notify();
        });
        return () => {
          unsubscribeGraph?.();
          unsubscribeIndex?.();
          scope.dispose();
        };
      },
    };
    // key is the immutable ordered address proxy, including layer paths.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, graph, key, dependency]);
  return useSyncExternalStore(owner.subscribe, owner.read, owner.read);
}
