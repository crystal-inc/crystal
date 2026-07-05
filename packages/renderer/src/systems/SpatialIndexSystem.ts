// packages/renderer/src/systems/SpatialIndexSystem.ts
import {
  getNodeRotatedVisualBounds,
  type SpatialIndex,
} from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { DirtyFlags } from '../types';
import type { EngineSystem } from './SystemLayer';

const ALL_SENTINEL = '__all__';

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
): void {
  if (dirtyIds.has(ALL_SENTINEL)) {
    const allNodes = graph.getAllNodes();
    const entries: [string, ReturnType<typeof getNodeRotatedVisualBounds>][] = [];
    for (const id of allNodes.keys()) {
      entries.push([id, getNodeRotatedVisualBounds(graph, id)]);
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
    index.update(id, getNodeRotatedVisualBounds(graph, id));
    // Cascade: a parent move shifts descendants' world AABBs with no per-child
    // dirty signal, so re-derive each descendant's bounds from the current graph.
    for (const desc of graph.getDescendants(id)) {
      index.update(desc.id, getNodeRotatedVisualBounds(graph, desc.id));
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
    const indexed = index.search({ x: -HUGE, y: -HUGE, width: 2 * HUGE, height: 2 * HUGE });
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

  init(context: SharedEngineContext): void {
    this.context = context;
    // Initial full rebuild so the index is populated before the first query.
    reconcileSpatialIndex(
      context.state.getGraph(),
      context.spatialIndex,
      new Set([ALL_SENTINEL]),
    );
  }

  update(dirty?: DirtyFlags): void {
    if (!dirty) return;
    reconcileSpatialIndex(
      this.context.state.getGraph(),
      this.context.spatialIndex,
      dirty.nodes,
    );
  }

  destroy(): void {
    this.context?.spatialIndex.clear();
  }
}
