import { createCacheScope, type CacheScope } from '@repo/shared';
import {
  getNodeRotatedVisualBounds,
  getNodeVisualBounds,
  SpatialIndex,
  type Bounds,
} from '@repo/engine/geometry';
import type { BaseNode } from '@repo/engine/nodes';
import {
  collectTopLevelSceneTargets,
  nodeSceneTargets,
  isComponentIndexChangeSource,
  type SceneGraphLike,
} from '@repo/engine/scene';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { GesturePresence } from '../../core/PresenceProvider';
import { drawnSceneRead } from './drawnSceneRead';
import { projectedSceneGraph } from '../../rendering/helpers/projectedSceneGraph';
import { instanceAwareNodeBounds } from '../../selection/projectSceneSelection';

interface MarqueeScene {
  readonly source: SceneGraphLike;
  readonly version: number;
  readonly presence: GesturePresence | null;
  readonly graph: SceneGraphLike;
  readonly index: SpatialIndex;
  readonly nodeBounds: (id: string) => Bounds;
}

/**
 * Gesture-owned selection geometry. Ordinary scenes keep the committed index.
 * Only changed nodes and their descendants need a supplemental index.
 * Derived geometry is captured once, not scanned on every move.
 * Source/overlay changes invalidate the capture; selection changes do not.
 */
export class MarqueeSceneQuery {
  private readonly scope = createCacheScope();
  // One capture per gesture, bounded by the scene's queried nodes. Graph,
  // component, overlay or presence changes invalidate it; every exit releases it.
  private readonly scene = this.scope.slot<MarqueeScene | null>(null);
  // Each capture owns its queried-node maps and optional supplemental index.
  // Root invalidation disposes the previous child; registrations cannot grow
  // with repeated source/overlay changes during a gesture.
  private captureScope: CacheScope | null = null;
  private unsubscribers: (() => void)[] = [];

  private readonly context: SharedEngineContext;

  constructor(context: SharedEngineContext) {
    this.context = context;
    this.scope.own(() => {
      const capture = this.captureScope;
      this.captureScope = null;
      capture?.dispose();
    });
  }

  begin(): void {
    if (this.scope.disposed)
      throw new Error('Marquee scene query is destroyed');
    this.clear();
    const invalidate = () => {
      this.scope.clear();
    };
    const local = this.context.localScene;
    if (local) this.unsubscribers.push(local.subscribe(invalidate));
    const components = this.context.state.getComponentIndex();
    if (isComponentIndexChangeSource(components)) {
      this.unsubscribers.push(components.subscribeComponentIndex(invalidate));
    }
  }

  query(bounds: Bounds): {
    graph: SceneGraphLike;
    candidateIds: string[];
    nodeBounds: (id: string) => Bounds;
  } {
    if (this.scope.disposed)
      throw new Error('Marquee scene query is destroyed');
    const source = this.context.state.getGraph();
    const version = source.getVersion();
    const presence = this.context.presence?.getLocalPresence() ?? null;
    if (
      !this.scene.current ||
      this.scene.current.source !== source ||
      this.scene.current.version !== version ||
      this.scene.current.presence !== presence
    ) {
      this.scope.clear();
      const capture = createCacheScope();
      this.captureScope = capture;
      try {
        this.scene.current = this.capture(source, version, presence, capture);
      } catch (error) {
        this.scope.clear();
        throw error;
      }
    }
    const indexed = this.context.spatialIndex.search(bounds);
    const extra =
      this.scene.current.index === this.context.spatialIndex
        ? undefined
        : this.scene.current.index.search(bounds);
    return {
      graph: this.scene.current.graph,
      candidateIds: extra?.length ? [...indexed, ...extra] : indexed,
      nodeBounds: this.scene.current.nodeBounds,
    };
  }

  clear(): void {
    const unsubscribers = this.unsubscribers;
    this.unsubscribers = [];
    const failures: unknown[] = [];
    for (const unsubscribe of unsubscribers) {
      try {
        unsubscribe();
      } catch (error) {
        failures.push(error);
      }
    }
    try {
      this.scope.clear();
    } catch (error) {
      failures.push(error);
    }
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1)
      throw new AggregateError(failures, 'Failed to release marquee scene');
  }

  destroy(): void {
    try {
      this.clear();
    } finally {
      this.scope.dispose();
    }
  }

  private capture(
    source: SceneGraphLike,
    version: number,
    presence: GesturePresence | null,
    capture: CacheScope,
  ): MarqueeScene {
    const local = this.context.localScene;
    if ((!local || local.isEmpty()) && !presence?.overrides.size) {
      return {
        source,
        version,
        presence,
        graph: source,
        index: this.context.spatialIndex,
        nodeBounds: this.cachedBounds(source, capture),
      };
    }
    // Only the geometry read is needed: building drawnScene's fallback search
    // would walk the overrides again before we build our gesture-local index.
    const visible = drawnSceneRead(this.context).graph;
    const seeds = new Set([
      ...(local?.overriddenIds() ?? []),
      ...(local?.reparentedIds() ?? []),
      ...(local?.hiddenIds() ?? []),
      ...(presence?.overrides.keys() ?? []),
    ]);
    const roots = collectTopLevelSceneTargets(
      source,
      nodeSceneTargets([...seeds]),
      (target) =>
        target.kind === 'node' && source.getNode(target.nodeId) !== undefined,
    );
    const affected = new Set<string>();
    for (const root of roots) {
      if (root.kind !== 'node') continue;
      affected.add(root.nodeId);
      for (const descendant of source.getDescendants(root.nodeId))
        affected.add(descendant.id);
    }
    const nodes = capture.map<string, BaseNode | undefined>();
    for (const id of affected) nodes.set(id, visible.getNode(id));
    const getNode = (id: string): BaseNode | undefined => {
      if (!nodes.has(id)) nodes.set(id, source.getNode(id));
      return nodes.get(id);
    };
    const hasGhosts = (local?.size().ghosts ?? 0) > 0;
    const children = capture.map<string | null, readonly string[]>();
    const getChildIds = (id: string | null): readonly string[] => {
      let ids = children.get(id);
      if (!ids) {
        const visibleIds = visible.getChildIds(id);
        ids = hasGhosts
          ? visibleIds.filter((child) => source.getNode(child) !== undefined)
          : visibleIds;
        children.set(id, ids);
      }
      return ids;
    };
    const graph = projectedSceneGraph(source, getNode, {
      getChildIds,
      getRootIds: () => getChildIds(null),
    });
    const index = new SpatialIndex();
    capture.own(() => index.clear());
    const input = {
      pageId: this.context.state.getActivePageId(),
      graph,
      components: this.context.state.getComponentIndex(),
    };
    const nodeBounds = instanceAwareNodeBounds(input, (id) =>
      getNodeRotatedVisualBounds(graph, id),
    );
    const entries: [string, Bounds][] = [];
    for (const id of affected) {
      if (graph.getNode(id)) entries.push([id, nodeBounds(id)]);
    }
    index.bulkLoad(entries);
    return {
      source,
      version,
      presence,
      graph,
      index,
      nodeBounds: this.cachedBounds(graph, capture),
    };
  }

  /** Lazy per-gesture bounds: untouched nodes cost nothing. The enclosing
   * capture is discarded on source, component, overlay or presence changes. */
  private cachedBounds(
    graph: SceneGraphLike,
    capture: CacheScope,
  ): (id: string) => Bounds {
    const preciseBounds = instanceAwareNodeBounds(
      {
        pageId: this.context.state.getActivePageId(),
        graph,
        components: this.context.state.getComponentIndex(),
      },
      (id) => getNodeVisualBounds(graph, id),
    );
    const bounds = capture.map<string, Bounds>();
    return (id) => {
      let value = bounds.get(id);
      if (!value) {
        value = preciseBounds(id);
        bounds.set(id, value);
      }
      return value;
    };
  }
}
