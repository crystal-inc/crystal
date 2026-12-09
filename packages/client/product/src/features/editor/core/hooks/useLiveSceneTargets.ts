/** Resolve captured addresses against their current source when an action runs. */
import { useMemo, useSyncExternalStore } from 'react';
import {
  resolveSceneTargets,
  sceneTargetKey,
  type ResolvedSceneTarget,
} from '@repo/engine/scene';
import { WorldTransformCache } from '@repo/engine/geometry';
import {
  effectiveSceneGraph,
  getActiveAuthoredEditProjection,
  createEffectiveTransformFrame,
  projectAuthoredEditNode,
  resolveEffectiveWorldAffine,
} from '@repo/renderer';
import { useSceneGraph } from '@/features/editor/core/hooks/useSelectedScene';
import { useCanvasPorts, useCanvasPageStore } from './useCanvasState';
import { useOptionalCanvasSession } from '../workspace/CanvasSessionContext';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  getCurrentDoc,
  subscribeCurrentDoc,
} from '@/features/editor/core/engine/currentDoc';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '@/features/editor/core/engine/currentLocalScene';
import { resolveScenePageId } from '@/features/editor/core/engine/scenePage';
import { useWorkspacePresence } from '../workspace/collaboration/useWorkspacePresence';

export function useLiveSceneTargets(targets: readonly ResolvedSceneTarget[]) {
  const doc = useWorkspaceDoc();
  const session = useOptionalCanvasSession();
  const ports = useCanvasPorts();
  const presenceSource = useWorkspacePresence();
  const { getLocalScene, subscribeLocalScene } = useMemo(
    () => ({
      getLocalScene: session
        ? session.getLocalScene
        : () => getCurrentLocalScene(presenceSource),
      subscribeLocalScene: session
        ? session.subscribeRenderer
        : (listener: () => void) =>
            subscribeCurrentLocalScene(listener, presenceSource),
    }),
    [session, presenceSource],
  );
  const graph = useSceneGraph();
  const activePageId = useCanvasPageStore((s) => s.activePageId);
  const localScene = useSyncExternalStore(
    subscribeLocalScene,
    getLocalScene,
    () => null,
  );
  const pageId = graph
    ? resolveScenePageId(doc, graph, activePageId)
    : undefined;
  const addressKey = targets
    .map(({ target }) => sceneTargetKey(target))
    .join('\n');
  // Authority is canonical lifecycle state, not a node cache. Every source
  // replacement retires previously captured actions, including A→B→A, unmount
  // and StrictMode cleanup. No listener runs for ordinary scene revisions.
  const authority = useMemo(() => {
    const life = { generation: 0, mounted: false };
    const isCurrent = () =>
      graph !== null &&
      pageId !== undefined &&
      (session
        ? session.binding.isCurrent() && session.document === doc
        : getCurrentDoc() === doc) &&
      ports.scene.getState().graph === graph &&
      doc.getPage(pageId)?.sceneGraph === graph &&
      resolveScenePageId(doc, graph, ports.page.getState().activePageId) ===
        pageId &&
      getLocalScene() === localScene &&
      (!localScene || (graph !== null && localScene.isBasedOn(graph)));
    return {
      read: () => addressKey + ':' + life.generation,
      allows: (lease: string) =>
        life.mounted &&
        lease === addressKey + ':' + life.generation &&
        isCurrent(),
      subscribe: (notify: () => void) => {
        life.mounted = true;
        const retire = () => {
          life.generation++;
          notify();
        };
        const unsubscribeRebind = localScene?.subscribe((change) => {
          if (change.kind === 'rebind') retire();
        });
        const removers = [
          () => unsubscribeRebind?.(),
          session ? () => {} : subscribeCurrentDoc(retire),
          subscribeLocalScene(retire),
          ports.scene.subscribe((next, prev) => {
            if (next.graph !== prev.graph) retire();
          }),
          ports.page.subscribe((next, prev) => {
            if (next.activePageId !== prev.activePageId) retire();
          }),
        ];
        return () => {
          life.mounted = false;
          life.generation++;
          for (const remove of removers) remove();
        };
      },
    };
  }, [
    doc,
    graph,
    pageId,
    localScene,
    addressKey,
    session,
    ports,
    getLocalScene,
    subscribeLocalScene,
  ]);
  const lease = useSyncExternalStore(
    authority.subscribe,
    authority.read,
    authority.read,
  );
  return useMemo(() => {
    const addresses = targets.map(({ target }) => target);
    return (): readonly ResolvedSceneTarget[] => {
      if (!graph || !pageId || !authority.allows(lease)) return [];
      // Overlay reads are admitted only for addresses absent from canonical graph:
      // using a scrub's own override here feeds the field its own preview.
      const ghosts = addresses.some(
        (target) => target.kind === 'node' && !graph.getNode(target.nodeId),
      );
      const source =
        ghosts && localScene ? effectiveSceneGraph(graph, localScene) : graph;
      const resolved = resolveSceneTargets({
        pageId,
        graph: source,
        components: doc.componentIndex,
        targets: addresses,
      });
      if (resolved.length !== addresses.length) return [];
      const presence = getActiveAuthoredEditProjection(presenceSource);
      if (!presence || presence.overrides.size === 0) return resolved;
      // Call-local cache lives only through this action. Preserve authored preview
      // semantics without retaining a mutable React snapshot or a second cache map.
      const world = new WorldTransformCache();
      try {
        const frame = createEffectiveTransformFrame(presence);
        return resolved.map((target) =>
          target.target.kind === 'node'
            ? {
                ...target,
                worldAffine: resolveEffectiveWorldAffine(
                  source,
                  world,
                  target.node.id,
                  frame,
                ),
                node: projectAuthoredEditNode(
                  source,
                  world,
                  target.node,
                  presence,
                  frame,
                ),
              }
            : target,
        );
      } finally {
        world.dispose();
      }
    };
  }, [
    doc,
    graph,
    pageId,
    localScene,
    targets,
    authority,
    lease,
    presenceSource,
  ]);
}
