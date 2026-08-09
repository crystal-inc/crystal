import { hasComponent } from '../nodes/guards';
import type { BaseNode } from '../nodes/types';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { detachInstanceInPlace } from './detachInstance';
import { pruneEmptyAncestors } from './pruneEmptyAncestors';

function addSubtreeToRemoval(
  graph: SceneGraphLike,
  nodeId: string,
  removal: Set<string>,
): void {
  removal.add(nodeId);
  for (const descendant of graph.getDescendants(nodeId)) {
    removal.add(descendant.id);
  }
}

function componentVariants(
  graph: SceneGraphLike,
  set: BaseNode,
): BaseNode[] {
  return graph
    .getChildren(set.id)
    .filter((child) => hasComponent(child, 'component'));
}

function buildRemovalSet(
  graph: SceneGraphLike,
  nodeIds: readonly string[],
): Set<string> {
  const removal = new Set<string>();
  for (const nodeId of nodeIds) addSubtreeToRemoval(graph, nodeId, removal);

  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const node of graph.getAllNodes().values()) {
      if (removal.has(node.id) || !hasComponent(node, 'componentSet')) continue;
      const variants = componentVariants(graph, node);
      const losesVariant = variants.some(({ id }) => removal.has(id));
      const hasSurvivingVariant = variants.some(({ id }) => !removal.has(id));
      if (!losesVariant || hasSurvivingVariant) continue;
      addSubtreeToRemoval(graph, node.id, removal);
      expanded = true;
    }
  }
  return removal;
}

function repairSurvivingDefaults(
  graph: SceneGraphLike,
  removal: ReadonlySet<string>,
): void {
  for (const node of graph.getAllNodes().values()) {
    if (removal.has(node.id) || !hasComponent(node, 'componentSet')) continue;
    if (!removal.has(node.components.componentSet.defaultVariantId)) continue;
    const fallback = componentVariants(graph, node).find(
      ({ id }) => !removal.has(id),
    );
    if (fallback) {
      graph.updateComponent(node.id, 'componentSet', {
        defaultVariantId: fallback.id,
      });
    }
  }
}

function findDependentInstance(
  graph: SceneGraphLike,
  removal: ReadonlySet<string>,
): BaseNode | undefined {
  for (const node of graph.getAllNodes().values()) {
    if (removal.has(node.id) || !hasComponent(node, 'instance')) continue;
    const { mainComponentId, activeVariantId } = node.components.instance;
    if (removal.has(mainComponentId) || removal.has(activeVariantId)) return node;
  }
  return undefined;
}

/**
 * Remove nodes while preserving every external instance whose component source
 * is part of the deletion.
 *
 * Atomicity is owned by the caller. A preservation failure throws so the
 * surrounding workspace action can roll back every detach and removal.
 */
export function removeNodesPreservingComponentInstances(
  graph: SceneGraphLike,
  nodeIds: readonly string[],
): void {
  const removal = buildRemovalSet(graph, nodeIds);

  while (true) {
    const instance = findDependentInstance(graph, removal);
    if (!instance) break;

    // TODO(product behavior): When only the selected variant is removed, keep
    // the node as an instance, show "Missing variant", and offer "Reset to
    // default" without switching it automatically. When the whole source
    // component is removed, keep the node as an instance and offer "Restore
    // Component", recreating the component at a nearby, easy-to-find place on
    // the canvas. Automatic detach is only the temporary behavior until both
    // experiences exist.
    const failure = detachInstanceInPlace(graph, instance.id);
    if (failure) throw new Error(failure.message, { cause: failure.cause });
  }

  repairSurvivingDefaults(graph, removal);

  const roots = [...removal].filter((id) => {
    const parentId = graph.getNode(id)?.parentId;
    return parentId === null || parentId === undefined || !removal.has(parentId);
  });
  const parentIds = new Set(
    roots.map((id) => graph.getNode(id)?.parentId ?? null),
  );
  for (const id of roots) graph.removeNode(id);
  for (const parentId of parentIds) pruneEmptyAncestors(graph, parentId);
}
