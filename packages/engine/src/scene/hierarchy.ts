import { visitSceneHierarchy } from './visitSceneHierarchy';
import {
  instanceLayerParentTarget,
  nodeSceneTargets,
  sceneTargetKey,
  type SceneTarget,
  type SceneTargetKey,
} from './targets';
import type { SceneGraphLike } from './SceneGraphLike';
import type { BaseNode, NodeId } from '../nodes/types';
import type { Point } from '../geometry/types';
import { getParentingConfig, isInertContainer } from '../nodes/typeConfig';
import {
  createNodeWorldAffineReader,
  invertAffine,
  mapAffinePoint,
  type Affine2D,
} from '../geometry/affine';
import { getSnapTarget } from '../snapping/getSnapTarget';
import { nodeClipContainsPoint } from './shapeHit';
import {
  getStyleTargetPolicy,
  type StyleTargetProperty,
} from './styleTargetPolicy';

export interface InsertionTargetQuery {
  /** Hit slop in world units around plain frames (not Auto Layout). */
  readonly pointTolerance?: number;
  /** The child-type rule; a refused container yields to its nearest accepting ancestor. */
  readonly accepts?: (node: BaseNode, graph: SceneGraphLike) => boolean;
  /** Leave this node and its whole subtree out of the search. */
  readonly skip?: (id: string) => boolean;
  /** During a reorder, test this container as a unit and skip its descendants. */
  readonly reorderContainer?: string | null;
  /** The node as currently seen (e.g. with a live gesture applied). */
  readonly node?: (authored: BaseNode) => BaseNode;
  /** The node's world affine as currently seen. */
  readonly worldAffine?: (id: string) => Affine2D;
}

/**
 * THE rule for which container a new node at a world point goes into: the
 * front-most visible, unlocked, non-instance container whose shape contains the
 * point, entered only where clipping lets the point through, and that accepts
 * the child. A container that refuses the child yields to its nearest accepting
 * ancestor. `null` means the page root.
 */
export function findInsertionTarget(
  graph: SceneGraphLike,
  point: Point,
  query: InsertionTargetQuery = {},
): string | null {
  const worldAffine = query.worldAffine ?? createNodeWorldAffineReader(graph);
  const insideShape = (node: BaseNode): boolean =>
    nodeClipContainsPoint(node, worldAffine(node.id), point);
  const accepts = (node: BaseNode) => query.accepts?.(node, graph) !== false;
  interface Candidate {
    readonly node: BaseNode;
    readonly insideClip?: boolean;
  }
  const contains = (
    { node, insideClip }: Candidate,
    exact: boolean,
  ): boolean => {
    if (!getParentingConfig(node).acceptsChildren || isInertContainer(node))
      return false;
    const id = node.id;
    const tolerance =
      !exact &&
      query.pointTolerance &&
      !node.components.children?.flexLayout &&
      getSnapTarget(graph, id)?.kind === 'frame'
        ? query.pointTolerance
        : 0;
    if (tolerance === 0) return insideClip ?? insideShape(node);
    let local: Point;
    try {
      local = mapAffinePoint(invertAffine(worldAffine(id)), point);
    } catch {
      return false;
    }
    const { width, height } = node.components.transform;
    return (
      local.x >= -tolerance &&
      local.y >= -tolerance &&
      local.x <= width + tolerance &&
      local.y <= height + tolerance
    );
  };

  // Enter a candidate from the front of the paint stack. Test the candidate
  // itself only after its unclipped children have had their chance.
  const pending: (string | Candidate)[] = [...graph.getRootIds()];
  const ancestors: Candidate[] = [];
  // A refused candidate may try its current ancestors before traversal resumes.
  // Keep the length of the already-checked prefix of the active path.
  let checkedAncestors = 0;
  const targetOf = (candidate: Candidate, exact: boolean): string | null => {
    if (!contains(candidate, exact)) return null;
    if (accepts(candidate.node)) return candidate.node.id;
    for (let i = ancestors.length - 1; i >= checkedAncestors; i--) {
      const ancestor = ancestors[i]!;
      if (contains(ancestor, false) && accepts(ancestor.node))
        return ancestor.node.id;
    }
    checkedAncestors = ancestors.length;
    return null;
  };
  while (pending.length) {
    const next = pending.pop()!;
    if (typeof next === 'string') {
      const id = next;
      if (query.skip?.(id)) continue;
      const authored = graph.getNode(id);
      const node = authored && (query.node?.(authored) ?? authored);
      if (
        !node ||
        !node.components.appearance.visible ||
        node.components.appearance.locked ||
        node.components.instance
      )
        continue;
      if (id === query.reorderContainer) {
        const target = targetOf({ node }, true);
        if (target !== null) return target;
        continue;
      }
      // The exact clip has already been measured at entry. Reuse it when
      // considering the frame itself unless the final query allows hit slop.
      const insideClip =
        node.components.children?.clipContent === true
          ? insideShape(node)
          : undefined;
      const candidate = { node, insideClip };
      pending.push(candidate);
      ancestors.push(candidate);
      if (insideClip !== false) {
        for (const child of graph.getChildIds(id)) pending.push(child);
      }
      continue;
    }
    ancestors.pop();
    if (ancestors.length < checkedAncestors) {
      checkedAncestors = ancestors.length;
      continue;
    }
    const target = targetOf(next, false);
    if (target !== null) return target;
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

  visitSceneHierarchy(ids, (id) => {
    const node = graph.getNode(id);
    if (!node) return;
    if (getParentingConfig(node).boxless) {
      if (policy.groupRoute === 'compatible-descendants') {
        return graph.getChildIds(id);
      }
      if (policy.groupRoute === 'unavailable') return;
    }
    if (!policy.supports(node)) return;
    if (seen.has(id)) return;
    seen.add(id);
    out.push(id);
  });
  return out;
}
