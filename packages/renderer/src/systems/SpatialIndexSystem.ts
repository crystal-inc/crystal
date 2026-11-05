import { createCacheScope } from '@repo/shared';
import { beginCanonicalSelectionSpatialFold } from '../core/CanonicalSelectionSpatialFold';
// packages/renderer/src/systems/SpatialIndexSystem.ts
import {
  getNodeRotatedVisualBounds,
  type Bounds,
  type SpatialIndex,
} from '@repo/engine/geometry';
import { getParentingConfig, hasComponent } from '@repo/engine/nodes';
import {
  componentIndexChangeInstances,
  isComponentIndexChangeSource,
  type ComponentIndexReader,
  type LocalScene,
  type SceneGraphLike,
} from '@repo/engine/scene';
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { DirtyFlags } from '../types';
import type { EngineSystem } from './SystemLayer';
import { instanceAwareNodeBounds } from '../selection/projectSceneSelection';
import { insertionIndexBounds } from '../rendering/helpers/insertionTargetBounds';
import { projectedSceneGraph } from '../rendering/helpers/projectedSceneGraph';
import {
  createInstanceLayoutNodeProjector,
  createInstanceTextLayoutProjection,
  instanceLayoutNodeProjector,
} from './sceneGeometry/instanceTextLayoutProjection';
import { textMetricsResourceVersion } from './sceneGeometry/textIntrinsicSize';
import {
  MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
  MAX_SYNC_TEXT_MEASUREMENT_BYTES,
} from '../text-metrics/types';

const ALL_SENTINEL = '__all__';

/** Include active-page instances whose effective root geometry comes from a dirty source set. */
export function expandComponentGeometryDirtyIds(
  graph: SceneGraphLike,
  pageId: string,
  components: ComponentIndexReader,
  dirtyIds: ReadonlySet<string>,
): ReadonlySet<string> {
  if (dirtyIds.has(ALL_SENTINEL)) return dirtyIds;
  const expanded = new Set(dirtyIds);
  const sourceSetIds = new Set<string>();
  // Call-local topology results: shared ancestor chains are read once, then
  // discarded with this expansion. Do not retain/share visual bounds here.
  const nearestComponentSets = new Map<string, string | null>();
  const nearestComponentSet = (start: string | null): string | null => {
    if (start === null) return null;
    const cached = nearestComponentSets.get(start);
    if (cached !== undefined) return cached;
    const path: string[] = [];
    const visited = new Set<string>();
    let current: string | null = start;
    let owner: string | null = null;
    while (current !== null) {
      const known = nearestComponentSets.get(current);
      if (known !== undefined) {
        owner = known;
        break;
      }
      if (visited.has(current)) break;
      visited.add(current);
      const node = graph.getNode(current);
      if (node === undefined) break;
      if (hasComponent(node, 'componentSet')) {
        owner = node.id;
        nearestComponentSets.set(current, owner);
        break;
      }
      path.push(current);
      current = node.parentId;
    }
    for (const id of path) nearestComponentSets.set(id, owner);
    return owner;
  };
  for (const id of dirtyIds) {
    const node = graph.getNode(id);
    if (node === undefined) continue;
    if (hasComponent(node, 'componentSet')) sourceSetIds.add(node.id);
    const ancestorSetId = nearestComponentSet(node.parentId);
    if (ancestorSetId !== null) sourceSetIds.add(ancestorSetId);
  }
  for (const componentSetId of sourceSetIds) {
    for (const instance of components.getInstances({
      pageId,
      nodeId: componentSetId,
    })) {
      if (
        instance.pageId === pageId &&
        graph.getNode(instance.nodeId) !== undefined
      ) {
        expanded.add(instance.nodeId);
      }
    }
  }
  return expanded;
}

/**
 * Bring `index` in step with the scene for the given dirty node ids.
 *
 * Two modes:
 * - **Full rebuild** when `dirtyIds` contains the `'__all__'` sentinel (page
 *   switch / initial sync): bulk-load every node's rotated visual AABB.
 * - **Incremental** otherwise: for each dirty id, either remove it (gone from
 *   the graph) or update its AABB. A REMOVED node triggers a ghost sweep —
 *   `SceneGraph.removeNode` is recursive, so a removed subtree's descendants
 *   may never appear as their own dirty ids; any indexed id no longer in the
 *   graph is dropped. An UPDATED node cascades to all its descendants:
 *   moving a parent frame shifts every descendant's WORLD AABB, but the engine
 *   fires no per-descendant change signal, so we must re-derive them here.
 */
export function reconcileSpatialIndex(
  graph: SceneGraphLike,
  index: SpatialIndex,
  dirtyIds: ReadonlySet<string>,
  nodeBounds: (id: string) => Bounds = (id) =>
    getNodeRotatedVisualBounds(graph, id),
  shouldIndex: (id: string) => boolean = () => true,
): void {
  if (dirtyIds.has(ALL_SENTINEL)) {
    const allNodes = graph.getAllNodes();
    const entries: [string, ReturnType<typeof getNodeRotatedVisualBounds>][] =
      [];
    for (const id of allNodes.keys()) {
      if (shouldIndex(id)) entries.push([id, nodeBounds(id)]);
    }
    index.bulkLoad(entries);
    return;
  }

  // Cascade: a parent move shifts descendants' world AABBs with no per-child
  // dirty signal, so each descendant's bounds are re-derived from the current
  // graph — once, however many of its ancestors are dirty with it.
  const { stale, sawRemoval } = staleSubtrees(graph, dirtyIds);
  for (const id of stale) {
    if (shouldIndex(id)) index.update(id, nodeBounds(id));
    else index.remove(id);
  }

  // Ghost sweep: a recursive removal can take descendants with it that never
  // surface as their own removed ids. SpatialIndex doesn't expose iteration
  // over its keys, so we search a world-spanning rect to recover every
  // currently-indexed id, then drop any the graph no longer knows about — so
  // a removed subtree leaves no stale entries. Only runs on the rare frame
  // where a removal was detected.
  if (sawRemoval) {
    for (const id of dirtyIds) if (!graph.getNode(id)) index.remove(id);
    const allNodes = graph.getAllNodes();
    const HUGE = 1e9;
    const indexed = index.search({
      x: -HUGE,
      y: -HUGE,
      width: 2 * HUGE,
      height: 2 * HUGE,
    });
    for (const id of indexed) {
      if (!allNodes.has(id)) index.remove(id);
    }
  }
}

/**
 * The existing dirty ids and every descendant of them, each once, plus whether
 * any dirty id is gone from the graph.
 */
function staleSubtrees(
  graph: SceneGraphLike,
  dirtyIds: Iterable<string>,
): { readonly stale: ReadonlySet<string>; readonly sawRemoval: boolean } {
  const stale = new Set<string>();
  let sawRemoval = false;
  for (const id of dirtyIds) {
    if (!graph.getNode(id)) {
      sawRemoval = true;
      continue;
    }
    // Already reached as a descendant of an earlier dirty id: so is its subtree.
    if (stale.has(id)) continue;
    stale.add(id);
    for (const desc of graph.getDescendants(id)) stale.add(desc.id);
  }
  return { stale, sawRemoval };
}

/**
 * Bring an index fully built at the graph's current version in step with a
 * whole-scene resync, re-deriving only what can have moved since: `staleIds`
 * and their subtrees. Every other box is the one a full build would derive
 * again. A large stale set is folded into one bulk load that keeps the other
 * boxes, so the tree is the one a full rebuild would load.
 */
function reconcileFreshIndex(
  graph: SceneGraphLike,
  index: SpatialIndex,
  staleIds: ReadonlySet<string>,
  nodeBounds: (id: string) => Bounds,
  shouldIndex: (id: string) => boolean,
): void {
  const { stale } = staleSubtrees(graph, staleIds);
  const allNodes = graph.getAllNodes();
  if (stale.size * 2 < allNodes.size) {
    for (const id of stale) {
      if (shouldIndex(id)) index.update(id, nodeBounds(id));
      else index.remove(id);
    }
    return;
  }
  const entries: [string, Bounds | null][] = [];
  for (const id of allNodes.keys()) {
    if (shouldIndex(id))
      entries.push([id, stale.has(id) ? nodeBounds(id) : null]);
  }
  index.bulkLoadKeeping(entries);
}

/**
 * The committed graph as its derived geometry settles it: canonical nodes
 * with only derived-background overrides (a hug frame's measured size, text
 * that grew to fit), never a gesture or remote preview. The spatial index
 * holds THESE bounds, so pointing can search them through the index instead
 * of scanning every derived node linearly; previews stay with the drawn
 * scene's own search. The committed graph itself when nothing is derived.
 */
export function settledSceneGraph(
  graph: SceneGraphLike,
  localScene: LocalScene | undefined,
): SceneGraphLike {
  if (
    !localScene ||
    !localScene.isBasedOn(graph) ||
    !localScene.hasDerivedBackground()
  )
    return graph;
  // Membership stays canonical: derived geometry adds and removes no node.
  return projectedSceneGraph(graph, (id) => localScene.getSettledNode(id), {
    getAllNodes: () => graph.getAllNodes(),
  });
}

function canBeInsertionTarget(graph: SceneGraphLike, id: string): boolean {
  const node = graph.getNode(id);
  return !!node && getParentingConfig(node).acceptsChildren;
}

export function reconcileInsertionIndex(
  graph: SceneGraphLike,
  index: SpatialIndex,
  dirtyIds: ReadonlySet<string>,
): void {
  reconcileSpatialIndex(
    graph,
    index,
    dirtyIds,
    (id) => insertionIndexBounds(graph, id),
    (id) => canBeInsertionTarget(graph, id),
  );
}

/**
 * Maintains the `SpatialIndex` from scene changes each frame. Hit-test
 * consumers (SelectionHandler / NodeDragInteraction candidate pre-filtering)
 * read it at pointer-event time, so it only needs to be current as of the last
 * completed frame. It does have to run after Scene Geometry: the index holds
 * settled (derived) bounds, and that system refeeds the ids it derived into
 * the same frame's dirty flags.
 */
export class SpatialIndexSystem implements EngineSystem {
  readonly name = 'spatialIndex';
  private context!: SharedEngineContext;
  private unsubscribeComponents: () => void = () => {};
  private readonly cacheScope = createCacheScope();
  /**
   * What the indexes were last fully built from. Owner: this system, capacity
   * 1 (plus the overlay ids held at that build). A whole-scene resync over the
   * SAME graph at the SAME version, page and component index — the frame every
   * engine runs right after `init`, or a resync no edit preceded — can only
   * differ from that build where derived geometry settles a node differently,
   * so it re-derives only those subtrees instead of every box on the page.
   * Revoked by any frame with node changes it does not rebuild from, any
   * component index change, and destroy; replaced by every full build.
   */
  private readonly fullBuild = this.cacheScope.slot<{
    readonly graph: SceneGraphLike;
    readonly version: number;
    readonly pageId: string;
    readonly components: ComponentIndexReader;
    readonly textResourceVersion: object | null;
    /** Ids an overlay overrode when the boxes were derived. */
    readonly overlayIds: ReadonlySet<string>;
  } | null>(null);

  init(context: SharedEngineContext): void {
    this.context = context;
    // Initial full rebuild so the index is populated before the first query.
    const graph = context.state.getGraph();
    const pageId = context.state.getActivePageId();
    const components = context.state.getComponentIndex();
    reconcileSpatialIndex(
      graph,
      context.spatialIndex,
      new Set([ALL_SENTINEL]),
      instanceAwareNodeBounds(
        {
          pageId,
          graph,
          components,
          projectLayoutNode: createInstanceLayoutNodeProjector(
            context.getTextLayoutMetricsProvider?.(),
            MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
          ),
        },
        (id) => getNodeRotatedVisualBounds(graph, id),
      ),
    );
    reconcileInsertionIndex(
      graph,
      context.insertionIndex,
      new Set([ALL_SENTINEL]),
    );
    context.insertionIndexGraph = graph;
    context.insertionIndexVersion = graph.getVersion();
    if (isComponentIndexChangeSource(components)) {
      // Built from the committed graph alone: no overlay box is in it.
      this.recordFullBuild(graph, pageId, components, new Set());
      this.unsubscribeComponents = components.subscribeComponentIndex(
        (change) => {
          // An instance's box can move with a source elsewhere; the next
          // resync cannot rely on the last build.
          this.fullBuild.current = null;
          const activePageId = context.state.getActivePageId();
          let affected = false;
          for (const instance of componentIndexChangeInstances(
            components,
            change,
          )) {
            if (instance.pageId !== activePageId) continue;
            context.dirtyTracker.markNode(instance.nodeId);
            affected = true;
          }
          if (affected) context.requestRender();
        },
      );
    }
  }

  update(dirty?: DirtyFlags): void {
    if (!dirty) return;
    const graph = this.context.state.getGraph();
    const pageId = this.context.state.getActivePageId();
    const components = this.context.state.getComponentIndex();
    const fold =
      dirty.nodes.size === 0
        ? null
        : beginCanonicalSelectionSpatialFold(
            this.context,
            graph,
            pageId,
            components,
          );
    // Runs after Scene Geometry, which refeeds the ids it derived this frame.
    const settled = settledSceneGraph(graph, this.context.localScene);
    const resync = dirty.nodes.has(ALL_SENTINEL);
    const previous = this.fullBuild.current;
    // A whole-scene resync no edit preceded since the last full build. The
    // selection fold wants every selected box derived: it takes the full path.
    const fresh =
      resync &&
      fold === null &&
      previous !== null &&
      previous.graph === graph &&
      previous.version === graph.getVersion() &&
      previous.pageId === pageId &&
      previous.components === components &&
      previous.textResourceVersion === this.textResourceVersion();
    if (dirty.nodes.size > 0) this.fullBuild.current = null;
    const textProjection = createInstanceTextLayoutProjection(
      this.context.getTextLayoutMetricsProvider?.(),
      resync
        ? MAX_TEXT_MEASUREMENT_BYTES_PER_PASS
        : MAX_SYNC_TEXT_MEASUREMENT_BYTES,
    );
    try {
      const bounds = instanceAwareNodeBounds(
        {
          pageId,
          graph: settled,
          components,
          projectLayoutNode: instanceLayoutNodeProjector(textProjection),
        },
        (id) => getNodeRotatedVisualBounds(settled, id, fold?.geometry),
      );
      if (fresh) {
        // Settled boxes differ from the build's only where an overlay
        // overrides a node now or did then; dirty ids join them.
        const overlayIds = this.overlayIds();
        const stale = new Set<string>(previous.overlayIds);
        for (const id of overlayIds) stale.add(id);
        for (const id of dirty.nodes) if (id !== ALL_SENTINEL) stale.add(id);
        reconcileFreshIndex(
          settled,
          this.context.spatialIndex,
          expandComponentGeometryDirtyIds(graph, pageId, components, stale),
          bounds,
          () => true,
        );
        reconcileFreshIndex(
          settled,
          this.context.insertionIndex,
          stale,
          (id) => insertionIndexBounds(settled, id),
          (id) => canBeInsertionTarget(settled, id),
        );
        this.recordFullBuild(graph, pageId, components, overlayIds);
      } else {
        reconcileSpatialIndex(
          settled,
          this.context.spatialIndex,
          expandComponentGeometryDirtyIds(
            graph,
            pageId,
            components,
            dirty.nodes,
          ),
          bounds,
        );
        reconcileInsertionIndex(
          settled,
          this.context.insertionIndex,
          dirty.nodes,
        );
        if (resync && isComponentIndexChangeSource(components))
          this.recordFullBuild(graph, pageId, components, this.overlayIds());
      }
      this.context.insertionIndexGraph = graph;
      this.context.insertionIndexVersion = graph.getVersion();
      fold?.finish();
      // A hot update keeps the interactive admission ceiling. Revisit roots
      // whose text did not fit rather than leaving their broad-phase boxes stale.
      for (const id of textProjection?.deferredInstanceIds ?? [])
        this.context.dirtyTracker.markNode(id);
      if (textProjection?.deferredInstanceIds.size)
        this.context.requestRender();
    } finally {
      fold?.abort();
    }
  }

  /** Every id an overlay overrides: a superset of what derived geometry settles. */
  private overlayIds(): ReadonlySet<string> {
    return new Set(this.context.localScene?.overriddenIds() ?? []);
  }

  private textResourceVersion(): object | null {
    const provider = this.context.getTextLayoutMetricsProvider?.();
    return provider ? textMetricsResourceVersion(provider) : null;
  }

  private recordFullBuild(
    graph: SceneGraphLike,
    pageId: string,
    components: ComponentIndexReader,
    overlayIds: ReadonlySet<string>,
  ): void {
    if (this.cacheScope.disposed) return;
    this.fullBuild.current = {
      graph,
      version: graph.getVersion(),
      pageId,
      components,
      textResourceVersion: this.textResourceVersion(),
      overlayIds,
    };
  }

  destroy(): void {
    this.unsubscribeComponents();
    this.unsubscribeComponents = () => {};
    this.cacheScope.dispose();
    this.context?.spatialIndex.clear();
    this.context?.insertionIndex.clear();
    this.context.insertionIndexGraph = null;
    this.context.insertionIndexVersion = -1;
  }
}
