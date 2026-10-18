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

  let sawRemoval = false;
  for (const id of dirtyIds) {
    const node = graph.getNode(id);
    if (!node) {
      index.remove(id);
      sawRemoval = true;
      continue;
    }
    if (shouldIndex(id)) index.update(id, nodeBounds(id));
    else index.remove(id);
    // Cascade: a parent move shifts descendants' world AABBs with no per-child
    // dirty signal, so re-derive each descendant's bounds from the current graph.
    for (const desc of graph.getDescendants(id)) {
      if (shouldIndex(desc.id)) index.update(desc.id, nodeBounds(desc.id));
      else index.remove(desc.id);
    }
  }

  // Ghost sweep: a recursive removal can take descendants with it that never
  // surface as their own removed ids. SpatialIndex doesn't expose iteration
  // over its keys, so we search a world-spanning rect to recover every
  // currently-indexed id, then drop any the graph no longer knows about — so
  // a removed subtree leaves no stale entries. Only runs on the rare frame
  // where a removal was detected.
  if (sawRemoval) {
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

  init(context: SharedEngineContext): void {
    this.context = context;
    // Initial full rebuild so the index is populated before the first query.
    const graph = context.state.getGraph();
    reconcileSpatialIndex(
      graph,
      context.spatialIndex,
      new Set([ALL_SENTINEL]),
      instanceAwareNodeBounds(
        {
          pageId: context.state.getActivePageId(),
          graph,
          components: context.state.getComponentIndex(),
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
    const components = context.state.getComponentIndex();
    if (isComponentIndexChangeSource(components)) {
      this.unsubscribeComponents = components.subscribeComponentIndex(
        (change) => {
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
    try {
      reconcileSpatialIndex(
        settled,
        this.context.spatialIndex,
        expandComponentGeometryDirtyIds(graph, pageId, components, dirty.nodes),
        instanceAwareNodeBounds({ pageId, graph: settled, components }, (id) =>
          getNodeRotatedVisualBounds(settled, id, fold?.geometry),
        ),
      );
      reconcileInsertionIndex(
        settled,
        this.context.insertionIndex,
        dirty.nodes,
      );
      this.context.insertionIndexGraph = graph;
      this.context.insertionIndexVersion = graph.getVersion();
      fold?.finish();
    } finally {
      fold?.abort();
    }
  }

  destroy(): void {
    this.unsubscribeComponents();
    this.unsubscribeComponents = () => {};
    this.context?.spatialIndex.clear();
    this.context?.insertionIndex.clear();
    this.context.insertionIndexGraph = null;
    this.context.insertionIndexVersion = -1;
  }
}
