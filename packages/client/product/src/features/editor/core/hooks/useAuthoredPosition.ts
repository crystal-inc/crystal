import { useMemo, useSyncExternalStore } from 'react';
import { createCacheScope } from '@repo/shared';
import {
  WorldTransformCache,
  getNodeAuthoredPosition,
} from '@repo/engine/geometry';
import type { ResolvedSceneTarget, SceneGraphLike } from '@repo/engine/scene';
import {
  createEffectiveTransformFrame,
  getActiveAuthoredEditProjection,
  getPreparedTranslationReadout,
  projectAuthoredEditNode,
  subscribeActiveAuthoredEditProjection,
  type AuthoredPositionReadout,
} from '@repo/renderer';
import { useWorkspacePresence } from '../workspace/collaboration/useWorkspacePresence';
import { useSceneGraph } from './useSelectedScene';
import { useOptionalCanvasSession } from '../workspace/CanvasSessionContext';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '../engine/currentLocalScene';
import { MIXED, type WithMixed } from '../utils/mixed';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { collectSceneTargetDependencies } from '../engine/sceneDependencies';
import { createSceneDependencyTracker } from './sceneDependencies';

interface Position {
  readonly x: WithMixed<number> | undefined;
  readonly y: WithMixed<number> | undefined;
}

/** One scalar subscription, independently of the inspector's other fields.
 * Owner: the canvas session and subscribed selection; capacity: one frame/answer and world cache
 * bounded by its queried nodes/ancestors. Cancel clears frame references;
 * unmount/source replacement releases the caches (including StrictMode replay).
 */
export function useAuthoredPosition(
  graph: SceneGraphLike | null,
  targets: readonly ResolvedSceneTarget[],
  source: 'snapshot' | 'canonical' = 'snapshot',
): Position {
  const doc = useWorkspaceDoc();
  const committedGraph = useSceneGraph();
  const session = useOptionalCanvasSession();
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
  const reader = useMemo(() => {
    const create = () => {
      const scope = createCacheScope();
      const world = new WorldTransformCache();
      scope.own(() => world.dispose());
      const cached = scope.slot<{
        presence: ReturnType<typeof getActiveAuthoredEditProjection>;
        version: number;
        overlayRevision: number;
        owner: ReturnType<typeof getLocalScene>;
        compatible: boolean;
        complete: boolean;
        value: Position;
      } | null>(null);
      const compiledNodes = scope.slot<{
        version: number;
        owner: ReturnType<typeof getLocalScene>;
        nodes: readonly ResolvedSceneTarget['node'][];
      } | null>(null);
      return {
        scope,
        world,
        cached,
        compiledNodes,
        overlayRevision: 0,
        subscribers: 0,
      };
    };
    const holder = { owned: create() };
    // Canonical batches reach this readout only through the targets' chains.
    const dependencies = createSceneDependencyTracker(doc, committedGraph, {
      collect: (collected) => {
        if (committedGraph)
          collectSceneTargetDependencies(
            committedGraph,
            targets.map(({ target }) => target),
            collected,
          );
      },
    });
    const selectedIds = new Set(
      targets.flatMap(({ target, node }) =>
        target.kind === 'node' ? [target.nodeId] : [target.instanceId, node.id],
      ),
    );
    const convert = (value: AuthoredPositionReadout): Position => ({
      x: value.x === 'mixed' ? MIXED : value.x,
      y: value.y === 'mixed' ? MIXED : value.y,
    });
    const read = (): Position => {
      const { scope, cached, compiledNodes } = holder.owned;
      // React can read after terminal cleanup and before replay subscribes.
      // Those reads use a temporary world cache and never refill a retired one.
      const transient = scope.disposed;
      const world = transient ? new WorldTransformCache() : holder.owned.world;
      try {
        const active = getActiveAuthoredEditProjection(presenceSource);
        const owner = getLocalScene();
        const compatible =
          !owner || !committedGraph || owner.isBasedOn(committedGraph);
        const complete = committedGraph?.hasCompleteShadowProjection() ?? true;
        const presence =
          active &&
          active.overrides.size > 0 &&
          (source === 'snapshot' || compatible)
            ? active
            : null;
        const version = graph?.getVersion() ?? 0;
        if (
          cached.current?.presence === presence &&
          cached.current.version === version &&
          cached.current.overlayRevision === holder.owned.overlayRevision &&
          cached.current.owner === owner &&
          cached.current.compatible === compatible &&
          cached.current.complete === complete
        )
          return cached.current.value;
        const compiled =
          complete && compatible
            ? getPreparedTranslationReadout(graph, presence)
            : null;
        if (
          compiled &&
          (compiledNodes.current?.version !== version ||
            compiledNodes.current?.owner !== owner)
        ) {
          const nodes = targets.flatMap((resolved) => {
            const node =
              source === 'canonical' &&
              resolved.target.kind === 'node' &&
              !resolved.node.components.instance
                ? graph?.getNode(resolved.target.nodeId)
                : resolved.node;
            return node ? [node] : [];
          });
          if (!scope.disposed)
            compiledNodes.current = { version, owner, nodes };
        }
        let value =
          presence && compiled && compiledNodes.current
            ? compiled.read(compiledNodes.current.nodes, presence)
            : null;
        if (!value) {
          const frame = createEffectiveTransformFrame(presence);
          let x: AuthoredPositionReadout['x'], y: AuthoredPositionReadout['y'];
          let first = true;
          for (const resolved of targets) {
            if (!first && x === 'mixed' && y === 'mixed') break;
            const current =
              source === 'canonical' &&
              resolved.target.kind === 'node' &&
              !resolved.node.components.instance
                ? ((compatible
                    ? owner?.getEffectiveNode(resolved.target.nodeId)
                    : undefined) ?? graph?.getNode(resolved.target.nodeId))
                : resolved.node;
            if (!current) continue;
            const node =
              graph && presence && resolved.target.kind === 'node'
                ? projectAuthoredEditNode(
                    graph,
                    world,
                    current,
                    presence,
                    frame,
                  )
                : current;
            const point = getNodeAuthoredPosition(node);
            if (first) {
              x = point.x;
              y = point.y;
              first = false;
            } else {
              if (!Object.is(x, point.x)) x = 'mixed';
              if (!Object.is(y, point.y)) y = 'mixed';
            }
          }
          value = { x, y };
        }
        const next = convert(value);
        const previous = cached.current?.value;
        const stable =
          previous &&
          Object.is(previous.x, next.x) &&
          Object.is(previous.y, next.y)
            ? previous
            : next;
        // Null releases the completed frame as well as its world projections.
        if (!presence) {
          world.clear();
          compiledNodes.current = null;
        }
        if (!scope.disposed)
          cached.current = {
            presence,
            version,
            overlayRevision: holder.owned.overlayRevision,
            owner,
            compatible,
            complete,
            value: stable,
          };
        return stable;
      } finally {
        if (transient) world.dispose();
      }
    };
    return {
      read,
      subscribe: (notify: () => void) => {
        if (holder.owned.scope.disposed) holder.owned = create();
        const lease = holder.owned;
        const resources = createCacheScope();
        let localResources = createCacheScope();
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
        const bindLocal = () => {
          if (!active || lease.scope.disposed) return;
          const previous = localResources;
          const current = createCacheScope();
          localResources = current;
          previous.dispose();
          if (!active || lease.scope.disposed || localResources !== current)
            return;
          const stop = getLocalScene()?.subscribe((change) => {
            if (!active || lease.scope.disposed || current.disposed) return;
            if (change.kind === 'rebind') {
              lease.compiledNodes.current = null;
              lease.cached.current = null;
              lease.world.clear();
              notifyCurrent();
            } else if (change.affectedIds.some((id) => selectedIds.has(id))) {
              lease.overlayRevision++;
              notifyCurrent();
            }
          });
          if (stop) own(current, stop);
        };
        try {
          own(
            resources,
            subscribeActiveAuthoredEditProjection(
              presenceSource,
              notifyCurrent,
            ),
          );
          own(resources, dependencies.subscribe(notifyCurrent));
          resources.own(() => localResources.dispose());
          bindLocal();
          own(
            resources,
            subscribeLocalScene(() => {
              if (!active || lease.scope.disposed) return;
              try {
                bindLocal();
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
  }, [
    doc,
    graph,
    targets,
    committedGraph,
    source,
    presenceSource,
    getLocalScene,
    subscribeLocalScene,
  ]);
  return useSyncExternalStore(reader.subscribe, reader.read, reader.read);
}
