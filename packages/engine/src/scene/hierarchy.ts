import {
  instanceLayerParentTarget,
  nodeSceneTargets,
  sceneTargetKey,
  type SceneTarget,
  type SceneTargetKey,
} from './targets';
import type { SceneGraphLike } from './SceneGraphLike';
import type { BaseNode, NodeId } from '../nodes/types';
import type { Bounds } from '../geometry/types';
import { hasComponent } from '../nodes/guards';
import {
  canAcceptChildInGraph,
  getParentingConfig,
  isInertContainer,
} from '../nodes/typeConfig';
import { overlapsFrame } from '../geometry/bounds';
import { getParentWorldOffset } from '../geometry/worldTransform';
import {
  getStyleTargetPolicy,
  type StyleTargetProperty,
} from './styleTargetPolicy';

/**
 * Returns the deepest frame whose bounds contain the given world-space point.
 * Traverses with accumulated parent offsets so nested frames work correctly.
 */
export function findFrameAtPoint(
  graph: SceneGraphLike,
  worldX: number,
  worldY: number,
): string | null {
  const rootIds = graph.getRootIds();

  const search = (
    id: string,
    offsetX: number,
    offsetY: number,
  ): string | null => {
    const n = graph.getNode(id);
    if (!n || !n.components.appearance.visible) return null;

    const t = n.components.transform;
    const nx = offsetX + t.x;
    const ny = offsetY + t.y;

    if (hasComponent(n, 'children')) {
      const children = graph.getChildIds(id);
      for (let i = children.length - 1; i >= 0; i--) {
        const hit = search(children[i]!, nx, ny);
        if (hit) return hit;
      }
    }

    if (!getParentingConfig(n).acceptsChildren) return null;
    if (isInertContainer(n)) return null;
    if (
      worldX >= nx &&
      worldX <= nx + t.width &&
      worldY >= ny &&
      worldY <= ny + t.height
    )
      return id;
    return null;
  };

  for (let i = rootIds.length - 1; i >= 0; i--) {
    const hit = search(rootIds[i]!, 0, 0);
    if (hit) return hit;
  }
  return null;
}

/**
 * Resolve a world-space drop point into `(parentId, localX, localY)`:
 *
 *  1. Locate the deepest frame containing the point via `findFrameAtPoint`.
 *  2. Apply `parentPredicate` to that frame (e.g. skip ComponentSets) —
 *     a `false` result falls back to root.
 *  3. Subtract the parent's world offset so coordinates land in local space.
 *
 * Pure read — does NOT mutate the graph or insert anything. Shared by the
 * real `insertAtWorldPoint` (which inserts the node after this resolves)
 * and the LocalScene preview interpreter (which only needs the resolved
 * coordinates to position a ghost).
 */
export function resolveDropPoint(
  graph: SceneGraphLike,
  worldX: number,
  worldY: number,
  parentPredicate?: (parent: BaseNode) => boolean,
): { parentId: string | null; localX: number; localY: number } {
  const rawFrameId = findFrameAtPoint(graph, worldX, worldY);
  const rawFrame = rawFrameId ? graph.getNode(rawFrameId) : null;
  const accept = rawFrame ? (parentPredicate?.(rawFrame) ?? true) : false;
  const parentId = accept ? rawFrameId : null;
  const offset = getParentWorldOffset(graph, parentId);
  return { parentId, localX: worldX - offset.x, localY: worldY - offset.y };
}

/**
 * Returns the deepest container that the dragged bounds overlap.
 */
export function findDropTargetContainer(
  graph: SceneGraphLike,
  draggedBounds: Bounds,
  excludeIds: Set<string>,
  overlapThreshold: number,
  isEscapeLocked?: (nodeId: string, frameId: string) => boolean,
  lockedNodeId?: string,
): string | null {
  if (draggedBounds.width * draggedBounds.height <= 0) return null;
  const rootIds = graph.getRootIds();

  const search = (
    id: string,
    parentWorldX: number,
    parentWorldY: number,
  ): string | null => {
    const node = graph.getNode(id);
    if (!node || !node.components.appearance.visible || excludeIds.has(id))
      return null;
    if (lockedNodeId && isEscapeLocked?.(lockedNodeId, id)) return null;

    const t = node.components.transform;
    const worldX = parentWorldX + t.x;
    const worldY = parentWorldY + t.y;

    if (hasComponent(node, 'children')) {
      const children = graph.getChildIds(id);
      for (let i = children.length - 1; i >= 0; i--) {
        const result = search(children[i]!, worldX, worldY);
        if (result) return result;
      }
    }

    if (!getParentingConfig(node).acceptsChildren) return null;
    // Check if this frame can accept the dragged node
    if (lockedNodeId) {
      const draggedNode = graph.getNode(lockedNodeId);
      if (draggedNode) {
        if (!canAcceptChildInGraph(graph, node, draggedNode)) return null;
      }
    }
    return overlapsFrame(
      draggedBounds,
      { x: worldX, y: worldY, width: t.width, height: t.height },
      overlapThreshold,
    )
      ? id
      : null;
  };

  for (let i = rootIds.length - 1; i >= 0; i--) {
    const result = search(rootIds[i]!, 0, 0);
    if (result) return result;
  }
  return null;
}

/** Keep only selected nodes without any selected ancestor, in input order. */
export function filterToTopLevel(
  graph: SceneGraphLike,
  ids: Iterable<NodeId>,
): NodeId[] {
  return filterSceneTargetsToTopLevel(graph, nodeSceneTargets(ids)).flatMap(
    (target) => (target.kind === 'node' ? [target.nodeId] : []),
  );
}

/**
 * A selected ancestor carries its descendants. Exact instance paths stay within
 * their owning instance, then continue through that instance's concrete parents.
 */
export function filterSceneTargetsToTopLevel(
  graph: SceneGraphLike,
  targets: Iterable<SceneTarget>,
): SceneTarget[] {
  const selected = new Map<SceneTargetKey, SceneTarget>();
  for (const target of targets) selected.set(sceneTargetKey(target), target);
  return filterMappedSceneTargetsToTopLevel(graph, selected);
}

/** Reuse the canonical membership map owned by selection stores. */
export function filterMappedSceneTargetsToTopLevel(
  graph: SceneGraphLike,
  selected: ReadonlyMap<SceneTargetKey, SceneTarget>,
): SceneTarget[] {
  const covered = new Map<SceneTargetKey, boolean>();
  return [...selected.values()].filter((target) => {
    let parent = sceneTargetParent(graph, target);
    const path = new Set<SceneTargetKey>();
    let hasSelectedAncestor = false;
    while (parent !== null) {
      const key = sceneTargetKey(parent);
      if (selected.has(key)) {
        hasSelectedAncestor = true;
        break;
      }
      const cached = covered.get(key);
      if (cached !== undefined) {
        hasSelectedAncestor = cached;
        break;
      }
      if (path.has(key)) break;
      path.add(key);
      parent = sceneTargetParent(graph, parent);
    }
    for (const key of path) covered.set(key, hasSelectedAncestor);
    return !hasSelectedAncestor;
  });
}

/** Shared ancestry for concrete nodes and exact paths within an instance. */
export function sceneTargetParent(
  graph: SceneGraphLike,
  target: SceneTarget,
): SceneTarget | null {
  if (target.kind === 'instance-layer') {
    return instanceLayerParentTarget(target.instanceId, target.layerPath);
  }
  const parentId = graph.getNode(target.nodeId)?.parentId;
  return parentId == null ? null : { kind: 'node', nodeId: parentId };
}

/**
 * Accept candidates ancestor-first, without evaluating descendants of an
 * accepted target. A broad-phase candidate alone never covers a descendant:
 * the caller's precise predicate must accept it first. Results retain input
 * order. Query-local state observes reparenting on the very next query.
 */
export function collectTopLevelSceneTargets(
  graph: SceneGraphLike,
  candidates: Iterable<SceneTarget>,
  accepts: (target: SceneTarget) => boolean,
): SceneTarget[] {
  interface Entry {
    target: SceneTarget;
    candidate: boolean;
    status: 'unvisited' | 'visiting' | 'done';
    selected: boolean;
    covered: boolean;
  }
  // Concrete IDs already provide exact identity. Only virtual paths need a
  // compound key; keeping the address spaces separate avoids serializing every
  // concrete candidate and ancestor merely to look them up within this query.
  const nodes = new Map<NodeId, Entry>();
  const layers = new Map<string, Entry>();
  const entries: Entry[] = [];
  const entryFor = (target: SceneTarget): Entry => {
    const map = target.kind === 'node' ? nodes : layers;
    const key = target.kind === 'node' ? target.nodeId : sceneTargetKey(target);
    let entry = map.get(key);
    if (entry === undefined) {
      entry = {
        target,
        candidate: false,
        status: 'unvisited',
        selected: false,
        covered: false,
      };
      map.set(key, entry);
      entries.push(entry);
    }
    return entry;
  };
  // Seed first: ancestors discovered by the walk must not reorder candidates.
  for (const target of candidates) entryFor(target).candidate = true;
  const path: Entry[] = [];
  for (const entry of entries) {
    if (entry.status === 'done') continue;
    let current: Entry | undefined = entry;
    while (current !== undefined && current.status === 'unvisited') {
      current.status = 'visiting';
      path.push(current);
      const parent = sceneTargetParent(graph, current.target);
      current = parent === null ? undefined : entryFor(parent);
    }
    let covered = current?.status === 'done' && current.covered;
    while (path.length > 0) {
      const item = path.pop()!;
      item.selected = !covered && item.candidate && accepts(item.target);
      covered ||= item.selected;
      item.covered = covered;
      item.status = 'done';
    }
  }
  const selected: SceneTarget[] = [];
  for (const entry of entries) {
    if (entry.selected) selected.push(entry.target);
  }
  return selected;
}

/** Resolve a selection through the compile-time-total per-property policy. */
export function resolveStyleTargetIds(
  graph: SceneGraphLike,
  ids: readonly NodeId[],
  property: StyleTargetProperty,
): NodeId[] {
  const policy = getStyleTargetPolicy(property);
  const out: NodeId[] = [];
  const seen = new Set<NodeId>();

  const visit = (id: NodeId): void => {
    const node = graph.getNode(id);
    if (!node) return;
    if (getParentingConfig(node).boxless) {
      if (policy.groupRoute === 'compatible-descendants') {
        for (const childId of graph.getChildIds(id)) visit(childId as NodeId);
        return;
      }
      if (policy.groupRoute === 'unavailable') return;
    }
    if (!policy.supports(node)) return;
    if (seen.has(id)) return;
    seen.add(id);
    out.push(id);
  };

  for (const id of ids) visit(id);
  return out;
}
