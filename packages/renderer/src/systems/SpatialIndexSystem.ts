import { beginCanonicalSelectionSpatialFold } from '../core/CanonicalSelectionSpatialFold';
// packages/renderer/src/systems/SpatialIndexSystem.ts
import {
  getNodeRotatedVisualBounds,
  withAncestorAffineReuse,
  type Bounds,
  type SpatialIndex,
} from '@repo/engine/geometry';
import { getParentingConfig, hasComponent } from '@repo/engine/nodes';
import {
  componentIndexChangeInstances,
  isComponentIndexChangeSource,
  type ComponentIndexReader,
  type SceneGraphLike,
} from '@repo/engine/scene';
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { DirtyFlags } from '../types';
import type { EngineSystem } from './SystemLayer';
import { instanceAwareNodeBounds } from '../selection/projectSceneSelection';
import { insertionIndexBounds } from '../rendering/helpers/insertionTargetBounds';

const ALL_SENTINEL = '__all__';

/** Bounds readers may reuse a scratch object between ids. Own its scalars
 * before gathering the next entry for a deferred tree update. */
function snapshotBounds(bounds: Bounds): Bounds {
  const { x, y, width, height } = bounds;
  return { x, y, width, height };
}

/** Include active-page instances whose effective root geometry comes from a dirty source set. */
export function expandComponentGeometryDirtyIds(
  graph: SceneGraphLike,
  pageId: string,
  components: ComponentIndexReader,
  dirtyIds: ReadonlySet<string>,
  geometryDirtyIds: ReadonlySet<string> = dirtyIds,
): ReadonlySet<string> {
  if (dirtyIds.has(ALL_SENTINEL)) return dirtyIds;
  // All source changes can affect instances, even when the source's own box
  // is unchanged. Start with the precise box set, then add those consumers.
  const expanded = new Set(geometryDirtyIds);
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
 *   the graph) or update its AABB. Overlapping dirty subtrees are visited once.
 *   A REMOVED node triggers a ghost sweep —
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
  return withAncestorAffineReuse(() => {
    if (dirtyIds.has(ALL_SENTINEL)) {
      const allNodes = graph.getAllNodes();
      const entries: [string, ReturnType<typeof getNodeRotatedVisualBounds>][] =
        [];
      for (const id of allNodes.keys()) {
        if (shouldIndex(id)) entries.push([id, snapshotBounds(nodeBounds(id))]);
      }
      index.bulkLoad(entries);
      return;
    }

    let sawRemoval = false;
    const visited = new Set<string>();
    const entries = new Map<string, Bounds | null>();
    const pending = [...dirtyIds].reverse();
    // Traverse the union of dirty subtrees once. A dirty parent and child must
    // not rebuild that child's bounds/tree entry twice, even in nested frames.
    while (pending.length > 0) {
      const id = pending.pop()!;
      if (visited.has(id)) continue;
      visited.add(id);
      const node = graph.getNode(id);
      if (node === undefined) {
        entries.set(id, null);
        sawRemoval = true;
        continue;
      }
      entries.set(id, shouldIndex(id) ? snapshotBounds(nodeBounds(id)) : null);
      const children = graph.getChildIds(id);
      for (let i = children.length - 1; i >= 0; i -= 1) {
        pending.push(children[i]!);
      }
    }
    index.updateMany(
      entries,
      sawRemoval ? (id) => graph.getNode(id) !== undefined : undefined,
    );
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
    try {
      // Membership/order alone does not change a parent's or its other children's
      // boxes. Real payload edits and derived geometry revoke hierarchyOnly.
      // Keep their subtree cascades, including component-source consumers.
      const hierarchyOnly = dirty.hierarchyOnly;
      const spatialDirtyIds = hierarchyOnly?.size
        ? new Set([...dirty.nodes].filter((id) => !hierarchyOnly.has(id)))
        : dirty.nodes;
      reconcileSpatialIndex(
        graph,
        this.context.spatialIndex,
        expandComponentGeometryDirtyIds(
          graph,
          pageId,
          components,
          dirty.nodes,
          spatialDirtyIds,
        ),
        instanceAwareNodeBounds({ pageId, graph, components }, (id) =>
          getNodeRotatedVisualBounds(graph, id, fold?.geometry),
        ),
      );
      reconcileInsertionIndex(
        graph,
        this.context.insertionIndex,
        spatialDirtyIds,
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
