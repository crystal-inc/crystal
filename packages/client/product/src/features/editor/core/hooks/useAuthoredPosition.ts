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
import { presenceProvider } from '../engine/presenceProvider';
import { useSceneGraph } from './useSelectedScene';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '../engine/currentLocalScene';
import { MIXED, type WithMixed } from '../utils/mixed';

interface Position {
  readonly x: WithMixed<number> | undefined;
  readonly y: WithMixed<number> | undefined;
}

/** One scalar subscription, independently of the inspector's other fields.
 * Owner: the subscribed selection; capacity: one frame/answer and world cache
 * bounded by its queried nodes/ancestors. Cancel clears frame references;
 * unmount/source replacement releases the caches (including StrictMode replay).
 */
export function useAuthoredPosition(
  graph: SceneGraphLike | null,
  targets: readonly ResolvedSceneTarget[],
  source: 'snapshot' | 'canonical' = 'snapshot',
): Position {
  const committedGraph = useSceneGraph();
  const reader = useMemo(() => {
    let scope = createCacheScope();
    let world = new WorldTransformCache();
    scope.own(() => world.dispose());
    let cached = scope.slot<{
      presence: ReturnType<typeof getActiveAuthoredEditProjection>;
      version: number;
      owner: ReturnType<typeof getCurrentLocalScene>;
      compatible: boolean;
      complete: boolean;
      value: Position;
    } | null>(null);
    let compiledNodes = scope.slot<{
      version: number;
      owner: ReturnType<typeof getCurrentLocalScene>;
      nodes: readonly ResolvedSceneTarget['node'][];
    } | null>(null);
    let subscribers = 0;
    const convert = (value: AuthoredPositionReadout): Position => ({
      x: value.x === 'mixed' ? MIXED : value.x,
      y: value.y === 'mixed' ? MIXED : value.y,
    });
    const read = (): Position => {
      const active = getActiveAuthoredEditProjection(presenceProvider);
      const owner = getCurrentLocalScene();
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
        if (!scope.disposed) compiledNodes.current = { version, owner, nodes };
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
              ? graph?.getNode(resolved.target.nodeId)
              : resolved.node;
          if (!current) continue;
          const node =
            graph && presence && resolved.target.kind === 'node'
              ? projectAuthoredEditNode(graph, world, current, presence, frame)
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
          owner,
          compatible,
          complete,
          value: stable,
        };
      return stable;
    };
    return {
      read,
      subscribe: (notify: () => void) => {
        if (scope.disposed) {
          scope = createCacheScope();
          world = new WorldTransformCache();
          scope.own(() => world.dispose());
          cached = scope.slot(null);
          compiledNodes = scope.slot(null);
        }
        subscribers++;
        const unsubscribe = subscribeActiveAuthoredEditProjection(
          presenceProvider,
          notify,
        );
        const unsubscribeCanonical = committedGraph?.subscribeAll(notify);
        let unsubscribeLocal: (() => void) | undefined;
        const bindLocal = () => {
          unsubscribeLocal?.();
          unsubscribeLocal = getCurrentLocalScene()?.subscribe((change) => {
            if (change.kind === 'rebind') {
              compiledNodes.current = null;
              cached.current = null;
              world.clear();
              notify();
            }
          });
        };
        bindLocal();
        const unsubscribeOwner = subscribeCurrentLocalScene(() => {
          bindLocal();
          notify();
        });
        return () => {
          unsubscribeCanonical?.();
          unsubscribeOwner();
          unsubscribeLocal?.();
          unsubscribe();
          if (--subscribers === 0) scope.dispose();
        };
      },
    };
  }, [graph, targets, committedGraph, source]);
  return useSyncExternalStore(reader.subscribe, reader.read, reader.read);
}
