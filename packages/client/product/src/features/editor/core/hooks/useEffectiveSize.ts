import { useMemo, useSyncExternalStore } from 'react';
import { createCachedSnapshotSource } from '@repo/shared';
import { WorldTransformCache } from '@repo/engine/geometry';
import {
  resolveSceneTarget,
  type ResolvedSceneTarget,
} from '@repo/engine/scene';
import {
  createEffectiveTransformFrame,
  effectiveSceneGraph,
  getActiveAuthoredEditProjection,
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
          const ids = targets.flatMap(({ target, node }) =>
            target.kind === 'node'
              ? [target.nodeId]
              : [target.instanceId, node.id],
          );
          const releaseScene = subscribeEffectiveSceneNodesFrom(
            {
              getLocalScene: session
                ? session.getLocalScene
                : () => getCurrentLocalScene(presence),
              getGraph: () => ports.scene.getState().graph,
              subscribeLocalScene: session
                ? session.subscribeRenderer
                : (listener) => subscribeCurrentLocalScene(listener, presence),
              subscribeGraph: (listener) =>
                ports.scene.subscribe((state, previous) => {
                  if (state.graph !== previous.graph) listener();
                }),
            },
            ids,
            notify,
          );
          const releaseComponents = targets.some(
            ({ target, rootInstance }) =>
              target.kind === 'instance-layer' || rootInstance !== undefined,
          )
            ? document.componentRegistry.subscribeComponentIndex(notify)
            : () => {};
          const releasePresence = subscribeActiveAuthoredEditProjection(
            presence,
            notify,
          );
          return () => {
            releasePresence();
            releaseComponents();
            releaseScene();
          };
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
