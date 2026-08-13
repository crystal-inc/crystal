// packages/renderer/src/systems/SpatialIndexSystem.ts
import {
  getNodeRotatedVisualBounds,
  type Bounds,
  type SpatialIndex,
} from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import {
  isComponentIndexChangeSource,
  type ComponentIndexReader,
  type SceneGraphLike,
} from '@repo/engine/scene';
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { DirtyFlags } from '../types';
import type { EngineSystem } from './SystemLayer';
import { instanceAwareNodeBounds } from '../selection/projectSceneSelection';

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
  for (const id of dirtyIds) {
    const node = graph.getNode(id);
    if (node === undefined) continue;
    if (hasComponent(node, 'componentSet')) sourceSetIds.add(node.id);
    for (const ancestor of graph.getAncestors(id)) {
      if (hasComponent(ancestor, 'componentSet')) {
        sourceSetIds.add(ancestor.id);
        break;
      }
    }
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
): void {
  if (dirtyIds.has(ALL_SENTINEL)) {
    const allNodes = graph.getAllNodes();
    const entries: [string, ReturnType<typeof getNodeRotatedVisualBounds>][] =
      [];
    for (const id of allNodes.keys()) {
      entries.push([id, nodeBounds(id)]);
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
    index.update(id, nodeBounds(id));
    // Cascade: a parent move shifts descendants' world AABBs with no per-child
    // dirty signal, so re-derive each descendant's bounds from the current graph.
    for (const desc of graph.getDescendants(id)) {
      index.update(desc.id, nodeBounds(desc.id));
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
 * Maintains the `SpatialIndex` from scene changes each frame. Hit-test
 * consumers (SelectionHandler / NodeDragInteraction candidate pre-filtering)
 * read it at pointer-event time, so it only needs to be current as of the last
 * completed frame — there is no intra-frame ordering dependency.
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
    const components = context.state.getComponentIndex();
    if (isComponentIndexChangeSource(components)) {
      this.unsubscribeComponents = components.subscribeComponentIndex(
        ({ pageId, componentSetIds, dependentInstances }) => {
          const activePageId = context.state.getActivePageId();
          let affected = false;
          const instances =
            dependentInstances ??
            [...componentSetIds].flatMap((componentSetId) =>
              components.getInstances({ pageId, nodeId: componentSetId }),
            );
          for (const instance of instances) {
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
    reconcileSpatialIndex(
      graph,
      this.context.spatialIndex,
      expandComponentGeometryDirtyIds(graph, pageId, components, dirty.nodes),
      instanceAwareNodeBounds({ pageId, graph, components }, (id) =>
        getNodeRotatedVisualBounds(graph, id),
      ),
    );
  }

  destroy(): void {
    this.unsubscribeComponents();
    this.unsubscribeComponents = () => {};
    this.context?.spatialIndex.clear();
  }
}
