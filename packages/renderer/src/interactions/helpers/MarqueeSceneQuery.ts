import { createCacheScope } from '@repo/shared';
import {
  getNodeRotatedVisualBounds,
  getNodeVisualBounds,
  getNodeWorldCorners,
  getNodeStrokeOutsetPerSide,
  mapWorldBoxCorners,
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
import { getMarqueeSelectionMode } from './marqueeSelectionPolicy';
import { projectedSceneGraph } from '../../rendering/helpers/projectedSceneGraph';
import {
  instanceAwareNodeBounds,
  instanceEffectiveHitBox,
  type RendererSceneRead,
} from '../../selection/projectSceneSelection';

import {
  createInstanceTextLayoutProjection,
  instanceLayoutNodeProjector,
  type InstanceTextLayoutProjection,
} from '../../systems/sceneGeometry/instanceTextLayoutProjection';
import { textMetricsResourceVersion } from '../../systems/sceneGeometry/textIntrinsicSize';

interface MarqueeScene {
  readonly textResourceVersion: object | null;
  readonly textProjection: InstanceTextLayoutProjection | undefined;
  readonly projectLayoutNode: RendererSceneRead['projectLayoutNode'];
  readonly source: SceneGraphLike;
  readonly version: number;
  readonly stagingRevision: number | undefined;
  readonly presence: GesturePresence | null;
  readonly graph: SceneGraphLike;
  readonly index: SpatialIndex;
  readonly nodeBounds: (id: string) => Bounds;
  readonly nodeCorners: (id: string) => ReturnType<typeof getNodeWorldCorners>;
  readonly selectionMode: (
    node: BaseNode,
  ) => ReturnType<typeof getMarqueeSelectionMode>;
}

/**
 * Gesture-owned selection geometry. Ordinary scenes keep the committed index.
 * Only changed nodes and their descendants need a supplemental index.
 * Derived geometry is captured once, not scanned on every move.
 * Source, overlay and staging changes invalidate the capture; selection changes do not.
 */
export class MarqueeSceneQuery {
  private readonly scope = createCacheScope();
  // One capture per gesture, bounded by the scene's queried nodes. Graph,
  // component, overlay, staging or presence changes invalidate it; every exit releases it.
  private readonly scene = this.scope.slot<MarqueeScene | null>(null);
  private readonly bounds = this.scope.map<string, Bounds>();
  private readonly modes = this.scope.map<
    string,
    ReturnType<typeof getMarqueeSelectionMode>
  >();
  private unsubscribers: (() => void)[] = [];

  private readonly context: SharedEngineContext;

  constructor(context: SharedEngineContext) {
    this.context = context;
  }

  begin(): void {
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
    source: SceneGraphLike;
    sourceVersion: number;
    graph: SceneGraphLike;
    projectLayoutNode: RendererSceneRead['projectLayoutNode'];
    candidateIds: string[];
    nodeBounds: (id: string) => Bounds;
    nodeCorners: (id: string) => ReturnType<typeof getNodeWorldCorners>;
    selectionMode: MarqueeScene['selectionMode'];
  } {
    const source = this.context.state.getGraph();
    const version = source.getVersion();
    const staging = this.context.staging;
    const stagingRevision = staging?.revision;
    const presence = this.context.presence?.getLocalPresence() ?? null;
    if (
      !this.scene.current ||
      this.scene.current.source !== source ||
      this.scene.current.version !== version ||
      this.scene.current.stagingRevision !== stagingRevision ||
      this.scene.current.presence !== presence ||
      this.scene.current.textResourceVersion !== this.textResourceVersion() ||
      (this.scene.current.textProjection?.deferredInstanceIds.size ?? 0) > 0
    ) {
      this.scope.clear();
      this.scene.current = this.capture(source, version, stagingRevision, presence);
    }
    const indexed = this.context.spatialIndex.search(bounds);
    const extra =
      this.scene.current.index === this.context.spatialIndex
        ? undefined
        : this.scene.current.index.search(bounds);
    const candidates = extra?.length ? [...indexed, ...extra] : indexed;
    return {
      source,
      sourceVersion: version,
      graph: this.scene.current.graph,
      projectLayoutNode: this.scene.current.projectLayoutNode,
      candidateIds: staging
        ? candidates.filter((id) => !staging.isStaged(id))
        : candidates,
      nodeBounds: this.scene.current.nodeBounds,
      nodeCorners: this.scene.current.nodeCorners,
      selectionMode: this.scene.current.selectionMode,
    };
  }

  clear(): void {
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.unsubscribers = [];
    this.scope.clear();
  }

  destroy(): void {
    this.clear();
    this.scope.dispose();
  }

  private capture(
    source: SceneGraphLike,
    version: number,
    stagingRevision: number | undefined,
    presence: GesturePresence | null,
  ): MarqueeScene {
    const textProjection = createInstanceTextLayoutProjection(
      this.context.getTextLayoutMetricsProvider?.(),
    );
    const projectLayoutNode = instanceLayoutNodeProjector(textProjection);
    const textResourceVersion = this.textResourceVersion();
    const local = this.context.localScene;
    if ((!local || local.isEmpty()) && !presence?.overrides.size) {
      return {
        source,
        version,
        stagingRevision,
        presence,
        textResourceVersion,
        textProjection,
        projectLayoutNode,
        graph: source,
        index: this.context.spatialIndex,
        nodeBounds: this.cachedBounds(source, projectLayoutNode),
        nodeCorners: this.worldCorners(source, projectLayoutNode),
        selectionMode: (node) => this.selectionMode(source, node),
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
    const nodes = new Map<string, BaseNode | undefined>();
    for (const id of affected) nodes.set(id, visible.getNode(id));
    const getNode = (id: string): BaseNode | undefined => {
      if (!nodes.has(id)) nodes.set(id, source.getNode(id));
      return nodes.get(id);
    };
    const hasGhosts = (local?.size().ghosts ?? 0) > 0;
    const children = new Map<string | null, readonly string[]>();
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
    const input = {
      projectLayoutNode,
      pageId: this.context.state.getActivePageId(),
      graph,
      components: this.context.state.getComponentIndex(),
    };
    const nodeBounds = instanceAwareNodeBounds(input, (id) =>
      getNodeRotatedVisualBounds(graph, id),
    );
    const entries: [string, Bounds][] = [];
    for (const id of affected) {
      if (graph.getNode(id) && !this.context.staging?.isStaged(id))
        entries.push([id, nodeBounds(id)]);
    }
    index.bulkLoad(entries);
    return {
      source,
      version,
      stagingRevision,
      presence,
      textResourceVersion,
      textProjection,
      projectLayoutNode,
      graph,
      index,
      nodeBounds: this.cachedBounds(graph, projectLayoutNode),
      nodeCorners: this.worldCorners(graph, projectLayoutNode),
      selectionMode: (node) => this.selectionMode(graph, node),
    };
  }

  private textResourceVersion(): object | null {
    const provider = this.context.getTextLayoutMetricsProvider?.();
    return provider ? textMetricsResourceVersion(provider) : null;
  }

  private selectionMode(
    graph: SceneGraphLike,
    node: BaseNode,
  ): ReturnType<typeof getMarqueeSelectionMode> {
    let mode = this.modes.get(node.id);
    if (mode === undefined) {
      mode = getMarqueeSelectionMode(graph, node);
      this.modes.set(node.id, mode);
    }
    return mode;
  }

  /** Instances share the effective placed box used by body hit testing. */
  private worldCorners(
    graph: SceneGraphLike,
    projectLayoutNode: RendererSceneRead['projectLayoutNode'],
  ): MarqueeScene['nodeCorners'] {
    const effectiveBox = instanceEffectiveHitBox({
      projectLayoutNode,
      pageId: this.context.state.getActivePageId(),
      graph,
      components: this.context.state.getComponentIndex(),
    });
    return (id) => {
      const box = effectiveBox(id);
      const node = box?.node ?? graph.getNode(id);
      if (!node) return null;
      const outset = getNodeStrokeOutsetPerSide(node);
      if (!box) return getNodeWorldCorners(graph, id, outset);
      const { width, height } = node.components.transform;
      return mapWorldBoxCorners(box.worldAffine, width, height, outset);
    };
  }

  /** Lazy per-gesture bounds: untouched nodes cost nothing. The enclosing
   * capture is discarded on source, component, overlay or presence changes. */
  private cachedBounds(
    graph: SceneGraphLike,
    projectLayoutNode: RendererSceneRead['projectLayoutNode'],
  ): (id: string) => Bounds {
    const preciseBounds = instanceAwareNodeBounds(
      {
        projectLayoutNode,
        pageId: this.context.state.getActivePageId(),
        graph,
        components: this.context.state.getComponentIndex(),
      },
      (id) => getNodeVisualBounds(graph, id),
    );
    return (id) => {
      let value = this.bounds.get(id);
      if (!value) {
        value = preciseBounds(id);
        this.bounds.set(id, value);
      }
      return value;
    };
  }
}
