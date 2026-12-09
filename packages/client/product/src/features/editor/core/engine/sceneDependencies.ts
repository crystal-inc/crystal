import type { BaseNode } from '@repo/engine/nodes';
import type {
  ComponentIndexChange,
  SceneGraphLike,
  SceneTarget,
} from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';

/**
 * What one reader of the scene depends on: the facts a graph batch or a
 * component-index change must touch before that reader's answer can move.
 */
export interface SceneDependencies {
  /** Nodes read: an edit, a move out or a removal of any of them counts. */
  readonly nodes: Set<string>;
  /** Roots whose whole subtree was read, so a node added or moved under one counts. */
  readonly subtreeRoots: Set<string>;
  /** Covered roots whose members were not listed: a removal or move out is
   * traced through the scene as it was before the batch
   * (`wasUnderCoveredRoot`), and a component change reaching an instance under
   * them counts. */
  readonly structureSubtrees: Set<string>;
  /** Parents whose direct child list was read; `null` is the page's root list. */
  readonly childLists: Set<string | null>;
  /** Instances resolved through a component source, and the sets they render. */
  readonly instances: Set<string>;
  readonly componentSets: Set<string>;
  /** The document-wide list of component sets (their own names and defaults). */
  componentSetList: boolean;
}

export function createSceneDependencies(): SceneDependencies {
  return {
    nodes: new Set(),
    subtreeRoots: new Set(),
    structureSubtrees: new Set(),
    childLists: new Set(),
    instances: new Set(),
    componentSets: new Set(),
    componentSetList: false,
  };
}

/** Record one node read, with the component source an instance renders. */
export function addSceneNodeDependency(
  graph: SceneGraphLike,
  dependencies: SceneDependencies,
  nodeId: string,
): void {
  dependencies.nodes.add(nodeId);
  const instance = graph.getNode(nodeId)?.components.instance;
  if (instance) {
    dependencies.instances.add(nodeId);
    dependencies.componentSets.add(instance.componentSetId);
  }
}

/**
 * A resolved target reads its own node, its ancestor chain (world placement,
 * clips, inherited Token Themes), a container's subtree (style membership and
 * descendants' paint, covered by its root) and, inside an instance, the component source that
 * instance renders. Siblings and unrelated subtrees never reach it.
 */
export function collectSceneTargetDependencies(
  graph: SceneGraphLike,
  targets: readonly SceneTarget[],
  dependencies: SceneDependencies,
): void {
  for (const target of targets) {
    const ownId = target.kind === 'node' ? target.nodeId : target.instanceId;
    if (target.kind === 'node') {
      const node = graph.getNode(target.nodeId);
      // Covered by its root alone: walking the members would cost every
      // reader the whole subtree on each collection.
      if (
        node?.components.children ||
        graph.getChildIds(target.nodeId).length
      ) {
        dependencies.subtreeRoots.add(target.nodeId);
        dependencies.structureSubtrees.add(target.nodeId);
      }
    }
    // The target itself may already be recorded by its own subtree walk; its
    // ancestors still have to be.
    addSceneNodeDependency(graph, dependencies, ownId);
    // A recorded ancestor already carries the rest of the chain.
    walkAncestors(graph, ownId, (id) => {
      if (dependencies.nodes.has(id)) return false;
      addSceneNodeDependency(graph, dependencies, id);
      return true;
    });
  }
}

/**
 * What an aggregate over the selected subtrees reads (Selection colors,
 * aggregated Behavior): each target's whole subtree, covered by its root, and
 * the component source an instance renders. Not the ancestors: where a
 * selection sits does not change what it contains.
 */
export function collectSelectionSubtreeDependencies(
  graph: SceneGraphLike,
  targets: readonly SceneTarget[],
  dependencies: SceneDependencies,
): void {
  for (const target of targets) {
    const id = target.kind === 'node' ? target.nodeId : target.instanceId;
    addSceneNodeDependency(graph, dependencies, id);
    // A leaf has no subtree to cover; it cannot gain one without changing.
    const node = graph.getNode(id);
    if (
      target.kind === 'instance-layer' ||
      node?.components.children ||
      graph.getChildIds(id).length
    ) {
      dependencies.subtreeRoots.add(id);
      dependencies.structureSubtrees.add(id);
    }
  }
}

/**
 * Visits `id`'s ancestors nearest first until `visit` returns false. Unbounded
 * on purpose: graph reads are a rooted forest, so the chain ends at a root.
 */
function walkAncestors(
  graph: SceneGraphLike,
  id: string,
  visit: (ancestorId: string) => boolean,
): void {
  let parentId = graph.getNode(id)?.parentId ?? null;
  while (parentId !== null && visit(parentId))
    parentId = graph.getNode(parentId)?.parentId ?? null;
}

/**
 * Whether any changed node can change what was read: it was read (edited, moved
 * out or removed), or it now sits in a read child list or under a covered root
 * (added or moved in). Nothing outside those can.
 */
export function isSceneChangeAffected(
  graph: SceneGraphLike,
  dependencies: SceneDependencies,
  changedIds: Iterable<string>,
): boolean {
  const { nodes, subtreeRoots, childLists } = dependencies;
  // Ancestors already shown to sit under no covered root, so changes sharing
  // a deep chain walk each link once per call.
  const uncovered = new Set<string>();
  for (const id of changedIds) {
    if (nodes.has(id) || subtreeRoots.has(id)) return true;
    const node = graph.getNode(id);
    if (!node) continue;
    if (childLists.has(node.parentId)) return true;
    if (subtreeRoots.size === 0) continue;
    const path: string[] = [];
    let covered = false;
    walkAncestors(graph, id, (ancestorId) => {
      covered = subtreeRoots.has(ancestorId);
      if (covered || uncovered.has(ancestorId)) return false;
      path.push(ancestorId);
      return true;
    });
    if (covered) return true;
    for (const ancestorId of path) uncovered.add(ancestorId);
  }
  return false;
}

/**
 * Whether any changed node sat under a covered root in `previous`, the scene
 * before the batch: a removal or a move out of an unlisted subtree leaves no
 * trace in the scene after it.
 */
export function wasUnderCoveredRoot(
  previous: ReadonlyMap<string, BaseNode>,
  dependencies: SceneDependencies,
  changedIds: Iterable<string>,
): boolean {
  const roots = dependencies.structureSubtrees;
  for (const id of changedIds) {
    let parentId = previous.get(id)?.parentId ?? null;
    while (parentId !== null) {
      if (roots.has(parentId)) return true;
      parentId = previous.get(parentId)?.parentId ?? null;
    }
  }
  return false;
}

/**
 * Whether a component-index change can move a read: it names a set an instance
 * renders or a listed instance, rebuilds a page while instances are read, or
 * changes a component set itself while the set list is read. Nested consumers
 * resolve through the registry. A source on another page reaches a reader only
 * through this signal, not through this page's graph.
 */
export function isComponentChangeAffected(
  doc: WorkspaceDoc,
  graph: SceneGraphLike,
  dependencies: SceneDependencies,
  change: ComponentIndexChange,
): boolean {
  const { instances, componentSets, structureSubtrees } = dependencies;
  if (structureSubtrees.size > 0) {
    if (change.nodeIds === undefined) return true;
    // A node changed under a covered root already reached the reader through
    // the graph; here only an instance a component source change reaches does.
    const covered: SceneDependencies = {
      ...dependencies,
      nodes: new Set(),
      childLists: new Set(),
    };
    if (
      (change.componentSetIds.size > 0 || change.dependentInstances) &&
      isSceneChangeAffected(
        graph,
        covered,
        doc.componentRegistry
          .affectedInstances(change)
          .map(({ nodeId }) => nodeId),
      )
    )
      return true;
  }
  if (dependencies.componentSetList) {
    if (change.nodeIds === undefined) return true;
    for (const id of change.nodeIds)
      if (change.componentSetIds.has(id)) return true;
  }
  if (instances.size === 0) return false;
  if (change.nodeIds === undefined) return true;
  for (const id of change.componentSetIds)
    if (componentSets.has(id)) return true;
  for (const id of change.nodeIds) if (dependencies.nodes.has(id)) return true;
  if (change.componentSetIds.size === 0 && !change.dependentInstances)
    return false;
  return doc.componentRegistry
    .affectedInstances(change)
    .some(({ nodeId }) => instances.has(nodeId));
}
