import { hasComponent } from '../nodes/guards';
import type {
  BaseNode,
  ComponentPropertyDef,
  ComponentPropertyRefsComponent,
} from '../nodes/types';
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

function componentVariants(graph: SceneGraphLike, set: BaseNode): BaseNode[] {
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

const COMPONENT_PROPERTY_REF_FIELDS = [
  'visible',
  'characters',
  'mainComponent',
] as const satisfies readonly (keyof ComponentPropertyRefsComponent)[];

function removeDefinitionRefsFromSubtree(
  graph: SceneGraphLike,
  ownerId: string,
  definitionId: string,
): void {
  for (const node of graph.getDescendants(ownerId)) {
    const refs = node.components.componentPropertyRefs;
    if (refs === undefined) continue;
    const next: ComponentPropertyRefsComponent = {};
    let changed = false;
    for (const field of COMPONENT_PROPERTY_REF_FIELDS) {
      const value = refs[field];
      if (value === undefined) continue;
      if (value === definitionId) {
        changed = true;
      } else {
        next[field] = value;
      }
    }
    if (!changed) continue;
    graph.removeComponent(node.id, 'componentPropertyRefs');
    if (Object.keys(next).length > 0) {
      graph.updateComponent(node.id, 'componentPropertyRefs', next);
    }
  }
}

function repairInstanceSwapReferences(
  graph: SceneGraphLike,
  removal: ReadonlySet<string>,
): void {
  const definitionsByOwner = new Map<string, readonly ComponentPropertyDef[]>();
  const removedDefinitionIdsByOwner = new Map<string, ReadonlySet<string>>();

  for (const node of graph.getAllNodes().values()) {
    if (removal.has(node.id)) continue;
    const definitions = node.components.componentPropertyDefs?.definitions;
    if (definitions === undefined) continue;

    const removedDefinitionIds: string[] = [];
    const nextDefinitions = definitions.flatMap((definition) => {
      if (definition.type !== 'instanceSwap') return [definition];
      if (
        typeof definition.defaultValue === 'string' &&
        removal.has(definition.defaultValue)
      ) {
        removedDefinitionIds.push(definition.id);
        return [];
      }
      const preferredValues = definition.preferredValues?.filter(
        (targetId) => !removal.has(targetId),
      );
      return preferredValues === undefined ||
        preferredValues.length === definition.preferredValues?.length
        ? [definition]
        : [{ ...definition, preferredValues }];
    });

    if (
      nextDefinitions.length !== definitions.length ||
      nextDefinitions.some(
        (definition, index) => definition !== definitions[index],
      )
    ) {
      if (nextDefinitions.length === 0) {
        graph.removeComponent(node.id, 'componentPropertyDefs');
      } else {
        graph.updateComponent(node.id, 'componentPropertyDefs', {
          definitions: nextDefinitions,
        });
      }
    }
    definitionsByOwner.set(node.id, nextDefinitions);
    if (removedDefinitionIds.length > 0) {
      removedDefinitionIdsByOwner.set(node.id, new Set(removedDefinitionIds));
    }
    for (const definitionId of removedDefinitionIds) {
      removeDefinitionRefsFromSubtree(graph, node.id, definitionId);
    }
  }

  for (const node of graph.getAllNodes().values()) {
    if (removal.has(node.id) || node.components.instance === undefined)
      continue;
    const values = node.components.componentProperties?.values;
    if (values === undefined) continue;
    const mainComponentId = node.components.instance.mainComponentId;
    for (const definitionId of removedDefinitionIdsByOwner.get(
      mainComponentId,
    ) ?? []) {
      if (Object.prototype.hasOwnProperty.call(values, definitionId)) {
        graph.removeComponentPropertyValue(node.id, definitionId);
      }
    }
    const definitions =
      definitionsByOwner.get(mainComponentId) ??
      graph.getNode(mainComponentId)?.components.componentPropertyDefs
        ?.definitions ??
      [];
    for (const definition of definitions) {
      if (definition.type !== 'instanceSwap') continue;
      const value = values[definition.id];
      if (typeof value === 'string' && removal.has(value)) {
        graph.removeComponentPropertyValue(node.id, definition.id);
      }
    }
  }
}

function isDependentInstance(
  node: BaseNode,
  removal: ReadonlySet<string>,
): boolean {
  if (removal.has(node.id) || !hasComponent(node, 'instance')) return false;
  const { mainComponentId, activeVariantId } = node.components.instance;
  return removal.has(mainComponentId) || removal.has(activeVariantId);
}

function newlyMaterializedDependentInstances(
  graph: SceneGraphLike,
  detachedRootId: string,
  removal: ReadonlySet<string>,
): BaseNode[] {
  const dependents: BaseNode[] = [];
  const pending = [...graph.getChildIdsLive(detachedRootId)];
  for (let index = 0; index < pending.length; index++) {
    const node = graph.getNodeLive(pending[index]!);
    if (node === undefined) continue;
    if (isDependentInstance(node, removal)) dependents.push(node);
    pending.push(...graph.getChildIdsLive(node.id));
  }
  return dependents;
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
  const pendingInstances = [...graph.getAllNodes().values()].filter((node) =>
    isDependentInstance(node, removal),
  );
  const queuedInstanceIds = new Set(pendingInstances.map(({ id }) => id));

  for (let index = 0; index < pendingInstances.length; index++) {
    const instance = graph.getNodeLive(pendingInstances[index]!.id);
    if (instance === undefined || !isDependentInstance(instance, removal)) {
      continue;
    }

    // TODO(product behavior): When only the selected variant is removed, keep
    // the node as an instance, show "Missing variant", and offer "Reset to
    // default" without switching it automatically. When the whole source
    // component is removed, keep the node as an instance and offer "Restore
    // Component", recreating the component at a nearby, easy-to-find place on
    // the canvas. Automatic detach is only the temporary behavior until both
    // experiences exist.
    const failure = detachInstanceInPlace(graph, instance.id);
    if (failure) throw new Error(failure.message, { cause: failure.cause });
    for (const nested of newlyMaterializedDependentInstances(
      graph,
      instance.id,
      removal,
    )) {
      if (queuedInstanceIds.has(nested.id)) continue;
      queuedInstanceIds.add(nested.id);
      pendingInstances.push(nested);
    }
  }

  repairSurvivingDefaults(graph, removal);
  repairInstanceSwapReferences(graph, removal);

  const roots = [...removal].filter((id) => {
    const parentId = graph.getNode(id)?.parentId;
    return (
      parentId === null || parentId === undefined || !removal.has(parentId)
    );
  });
  const parentIds = new Set(
    roots.map((id) => graph.getNode(id)?.parentId ?? null),
  );
  for (const id of roots) graph.removeNode(id);
  for (const parentId of parentIds) pruneEmptyAncestors(graph, parentId);
}
