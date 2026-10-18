import type { ComponentIndexChange, SceneGraphLike } from '@repo/engine/scene';

/**
 * What one aggregation read: every node it visited or referenced (including a
 * navigate target, whose existence decides a warning), and the roots whose
 * whole subtree it covers — the selected roots and each referenced component
 * set, so a node ADDED under one of them is recognised too.
 */
export interface BehaviorDependencies {
  readonly nodes: Set<string>;
  readonly subtreeRoots: Set<string>;
  /** Instances listed through their component, and the sets they render. */
  readonly instances: Set<string>;
  readonly componentSets: Set<string>;
}

export function createBehaviorDependencies(): BehaviorDependencies {
  return {
    nodes: new Set(),
    subtreeRoots: new Set(),
    instances: new Set(),
    componentSets: new Set(),
  };
}

/**
 * Whether a component-index change can re-resolve a listed instance: it names
 * a set one renders, an instance listed, or a node read; a whole-page rebuild
 * counts whenever any instance is listed. A source on another page reaches the
 * aggregation only through this signal, not through this page's graph.
 */
export function isBehaviorComponentChangeAffected(
  graph: SceneGraphLike,
  dependencies: BehaviorDependencies,
  change: ComponentIndexChange,
): boolean {
  if (dependencies.instances.size === 0) return false;
  if (change.nodeIds === undefined) return true;
  for (const id of change.componentSetIds) {
    if (dependencies.componentSets.has(id)) return true;
  }
  if (
    change.dependentInstances?.some(({ nodeId }) =>
      dependencies.instances.has(nodeId),
    )
  ) {
    return true;
  }
  return isBehaviorScopeAffected(graph, dependencies, change.nodeIds);
}

/** Bound on an ancestor walk; a deeper chain counts as affected. */
const MAX_ANCESTOR_STEPS = 1024;

/**
 * Whether any changed node can change what the aggregation lists: it was read
 * last time (edited, moved out or removed), or it now sits under a covered
 * root (added or moved in). Nothing outside those can.
 */
export function isBehaviorScopeAffected(
  graph: SceneGraphLike,
  dependencies: BehaviorDependencies,
  changedIds: Iterable<string>,
): boolean {
  for (const id of changedIds) {
    if (dependencies.nodes.has(id) || dependencies.subtreeRoots.has(id)) {
      return true;
    }
    let parentId = graph.getNode(id)?.parentId ?? null;
    for (let step = 0; parentId !== null; step++) {
      if (step >= MAX_ANCESTOR_STEPS) return true;
      if (dependencies.subtreeRoots.has(parentId)) return true;
      parentId = graph.getNode(parentId)?.parentId ?? null;
    }
  }
  return false;
}
