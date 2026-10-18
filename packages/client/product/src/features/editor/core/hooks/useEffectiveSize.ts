import { useMemo, useSyncExternalStore } from 'react';
import { createCacheScope, createCachedSnapshotSource } from '@repo/shared';
import { WorldTransformCache } from '@repo/engine/geometry';
import {
  readPublishedNativeRevision,
  resolveSceneTarget,
  type ResolvedSceneTarget,
} from '@repo/engine/scene';
import {
  createEffectiveTransformFrame,
  effectiveSceneGraph,
  getActiveAuthoredEditProjection,
  getPreparedTranslationReadout,
  projectAuthoredEditNode,
  subscribeActiveAuthoredEditProjection,
} from '@repo/renderer';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
  subscribeEffectiveSceneNodesFrom,
} from '../engine/currentLocalScene';
import { useOptionalCanvasSession } from '../workspace/CanvasSessionContext';
import { useWorkspacePresence } from '../workspace/collaboration/useWorkspacePresence';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { useCanvasPorts } from './useCanvasState';
import { MIXED, type WithMixed } from '../utils/mixed';
import { findScenePage } from '../engine/scenePage';

const EMPTY_SIZE = { width: undefined, height: undefined };
/** View-owned scalar readout: two answers only, invalidated by its exact graph,
 * overlay and authored frame. Position-only changes keep inspector membership intact. */
export function useEffectiveSize(targets: readonly ResolvedSceneTarget[]) {
  const session = useOptionalCanvasSession();
  const document = useWorkspaceDoc();
  const ports = useCanvasPorts();
  const presence = useWorkspacePresence();
  const source = useMemo(
    () =>
      createCachedSnapshotSource<{
        width: WithMixed<number> | undefined;
        height: WithMixed<number> | undefined;
      }>({
        fallback: EMPTY_SIZE,
        equal: (previous, next) =>
          Object.is(previous.width, next.width) &&
          Object.is(previous.height, next.height),
        subscribe(notify) {
          if (targets.length === 0) return () => {};
          const resolvesOccurrence = targets.some(
            ({ target, rootInstance }) =>
              target.kind === 'instance-layer' || rootInstance !== undefined,
          );
          const resources = createCacheScope();
          // Subscription-owned event provenance, one plan reference. No size
          // result is retained here: every explicit snapshot read stays live.
          // Any dimension/source event resets the consecutive-frame proof.
          const previousTranslation = resources.slot<{
            plan: NonNullable<ReturnType<typeof getPreparedTranslationReadout>>;
            gestureId: string;
          } | null>(null);
          const changed = () => {
            if (resources.disposed) return;
            previousTranslation.current = null;
            notify();
          };
          try {
            const ids = targets.flatMap(({ target, node }) =>
              target.kind === 'node'
                ? [target.nodeId]
                : [target.instanceId, node.id],
            );
            resources.own(
              subscribeEffectiveSceneNodesFrom(
                {
                  getLocalScene: session
                    ? session.getLocalScene
                    : () => getCurrentLocalScene(presence),
                  getGraph: () => ports.scene.getState().graph,
                  subscribeLocalScene: session
                    ? session.subscribeRenderer
                    : (listener) =>
                        subscribeCurrentLocalScene(listener, presence),
                  subscribeGraph: (listener) =>
                    ports.scene.subscribe((state, previous) => {
                      if (state.graph !== previous.graph) listener();
                    }),
                },
                ids,
                changed,
              ),
            );
            if (resolvesOccurrence)
              resources.own(
                document.componentRegistry.subscribeComponentIndex(changed),
              );
            resources.own(
              subscribeActiveAuthoredEditProjection(
                presence,
                resolvesOccurrence
                  ? () => {
                      if (resources.disposed) return;
                      const active = getActiveAuthoredEditProjection(presence);
                      const graph = ports.scene.getState().graph;
                      // The native gate precedes the prepared capability: a foreign
                      // graph's getVersion must never be called for this shortcut.
                      const translation =
                        active?.kind === 'drag' &&
                        graph &&
                        readPublishedNativeRevision(graph)?.complete
                          ? getPreparedTranslationReadout(graph, active)
                          : null;
                      const previous = previousTranslation.current;
                      previousTranslation.current =
                        translation && active
                          ? { plan: translation, gestureId: active.gestureId }
                          : null;
                      // Only successive prepared frames of the SAME current
                      // translation plan are x/y-only events. Start/end, resize,
                      // stale/replaced/unregistered plans and source events notify.
                      if (
                        translation &&
                        translation === previous?.plan &&
                        active?.gestureId === previous.gestureId
                      )
                        return;
                      notify();
                    }
                  : notify,
              ),
            );
          } catch (error) {
            resources.dispose();
            throw error;
          }
          return () => resources.dispose();
        },
        read() {
          const graph = ports.scene.getState().graph;
          const local = session
            ? session.getLocalScene()
            : getCurrentLocalScene(presence);
          const compatible = graph && local?.isBasedOn(graph) ? local : null;
          const active = getActiveAuthoredEditProjection(presence);
          const frame = createEffectiveTransformFrame(active);
          const world = new WorldTransformCache();
          let width: WithMixed<number> | undefined;
          let height: WithMixed<number> | undefined;
          let first = true;
          try {
            for (const resolved of targets) {
              const { target } = resolved;
              let node =
                target.kind === 'node'
                  ? (compatible?.getEffectiveNode(target.nodeId) ??
                    graph?.getNode(target.nodeId) ??
                    resolved.node)
                  : resolved.node;
              if (
                graph &&
                (target.kind === 'instance-layer' || node.components.instance)
              ) {
                const page = findScenePage(document, graph);
                if (page)
                  node =
                    resolveSceneTarget({
                      pageId: page.id,
                      graph: compatible
                        ? effectiveSceneGraph(graph, compatible)
                        : graph,
                      components: document.componentIndex,
                      target,
                    })?.node ?? node;
              }
              const patch = active?.overrides.get(node.id)?.transform;
              let nextWidth = node.components.transform.width;
              let nextHeight = node.components.transform.height;
              if (
                graph &&
                active &&
                active.kind !== 'drag' &&
                (!local || compatible) &&
                target.kind === 'node' &&
                (patch?.width !== undefined || patch?.height !== undefined)
              ) {
                const decoded = projectAuthoredEditNode(
                  graph,
                  world,
                  graph.getNode(target.nodeId) ?? node,
                  active,
                  frame,
                );
                if (patch.width !== undefined)
                  nextWidth = decoded.components.transform.width;
                if (patch.height !== undefined)
                  nextHeight = decoded.components.transform.height;
              }
              if (first) {
                width = nextWidth;
                height = nextHeight;
                first = false;
              } else {
                if (!Object.is(width, nextWidth)) width = MIXED;
                if (!Object.is(height, nextHeight)) height = MIXED;
              }
              if (width === MIXED && height === MIXED) break;
            }
            return { width, height };
          } finally {
            world.dispose();
          }
        },
      }),
    [targets, session, document, ports, presence],
  );
  return useSyncExternalStore(
    source.subscribe,
    source.getSnapshot,
    source.getSnapshot,
  );
}
