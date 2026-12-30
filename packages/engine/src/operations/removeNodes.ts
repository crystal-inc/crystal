import { hasComponent } from '../nodes/guards';
import type {
  BaseNode,
  ComponentPropertyDef,
  ComponentPropertyRefsComponent,
} from '../nodes/types';
import type { ComponentIndexReader } from '../scene/ComponentIndexReader';
import type {
  SceneGraphLike,
  SceneGraphsByPage,
} from '../scene/SceneGraphLike';
import { getVariantsOf } from '../scene/componentHelpers';
import { resolveInstanceLayer } from '../scene/resolvedInstanceTree';
import { readVariantProperties } from '../scene/variantProperties';
import { detachInstanceInPlace } from './detachInstance';
import { withNumberedNodeNames } from './assignNumberedNodeNames';
import { pruneEmptyAncestors } from './pruneEmptyAncestors';
import { writeVariantProperties } from './writeVariantProperties';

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

interface RemovalPlan {
  readonly nodeIds: ReadonlySet<string>;
  readonly componentSetIds: ReadonlySet<string>;
}

function affectedComponentSetId(
  graph: SceneGraphLike,
  node: BaseNode,
): string | undefined {
  if (hasComponent(node, 'componentSet')) return node.id;
  if (!hasComponent(node, 'componentVariant') || node.parentId === null) {
    return undefined;
  }
  const parent = graph.getNode(node.parentId);
  return parent && hasComponent(parent, 'componentSet') ? parent.id : undefined;
}

function buildRemovalPlan(
  graph: SceneGraphLike,
  nodeIds: readonly string[],
): RemovalPlan {
  const removal = new Set<string>();
  const componentSetIds = new Set<string>();
  for (const nodeId of nodeIds) {
    const root = graph.getNode(nodeId);
    if (root === undefined) continue;
    const subtree = [root, ...graph.getDescendants(nodeId)];
    for (const node of subtree) {
      removal.add(node.id);
      const componentSetId = affectedComponentSetId(graph, node);
      if (componentSetId !== undefined) componentSetIds.add(componentSetId);
    }
  }

  for (const componentSetId of componentSetIds) {
    if (removal.has(componentSetId)) continue;
    const variants = getVariantsOf(componentSetId, (id) =>
      graph.getChildren(id),
    );
    if (variants.length > 0 && variants.every(({ id }) => removal.has(id))) {
      addSubtreeToRemoval(graph, componentSetId, removal);
    }
  }
  return { nodeIds: removal, componentSetIds };
}

/** A surviving node whose write changes what some slot or instance renders. */
type NoteSourceChange = (pageId: string, nodeId: string) => void;

/** Keep a set that loses variants whole: its default variant and its values. */
function repairSurvivingSets(
  graph: SceneGraphLike,
  pageId: string,
  removal: ReadonlySet<string>,
  componentSetIds: ReadonlySet<string>,
  noteSourceChange: NoteSourceChange,
): void {
  for (const componentSetId of componentSetIds) {
    const node = graph.getNode(componentSetId);
    if (
      node === undefined ||
      removal.has(node.id) ||
      !hasComponent(node, 'componentSet')
    ) {
      continue;
    }
    const { defaultVariantId, variantAxes } = node.components.componentSet;
    const variants = getVariantsOf(node.id, (id) => graph.getChildren(id));
    const survivors = variants.filter(({ id }) => !removal.has(id));
    const defaultVariant =
      survivors.find(({ id }) => id === defaultVariantId) ?? survivors[0];
    if (!defaultVariant || survivors.length === variants.length) continue;
    const { valuesOf } = readVariantProperties(
      variantAxes,
      survivors,
      defaultVariant.id,
    );
    if (defaultVariant.id !== defaultVariantId) {
      graph.updateComponent(node.id, 'componentSet', {
        defaultVariantId: defaultVariant.id,
      });
      noteSourceChange(pageId, node.id);
    }
    writeVariantProperties(
      graph,
      node.id,
      variantAxes,
      new Map(survivors.map(({ id }) => [id, valuesOf(id)!])),
    );
  }
}

const COMPONENT_PROPERTY_REF_FIELDS = [
  'visible',
  'characters',
  'mainComponent',
] as const satisfies readonly (keyof ComponentPropertyRefsComponent)[];

function removeDefinitionRefsFromSubtree(
  graph: SceneGraphLike,
  pageId: string,
  ownerId: string,
  definitionId: string,
  noteSourceChange: NoteSourceChange,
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
    noteSourceChange(pageId, node.id);
    graph.removeComponent(node.id, 'componentPropertyRefs');
    if (Object.keys(next).length > 0) {
      graph.updateComponent(node.id, 'componentPropertyRefs', next);
    }
  }
}

function repairInstanceSwapReferences(
  scenes: SceneGraphsByPage,
  components: ComponentIndexReader,
  sourcePageId: string,
  removal: ReadonlySet<string>,
  noteSourceChange: NoteSourceChange,
): void {
  const definitionsByOwner = new Map<string, readonly ComponentPropertyDef[]>();
  const removedDefinitionIdsByOwner = new Map<string, ReadonlySet<string>>();
  const pages = scenes.getPageIds().map((pageId) => {
    const graph = scenes.scene(pageId);
    return { pageId, graph, nodes: [...graph.getAllNodes().values()] };
  });
  const ownerKeysById = new Map<string, string[]>();
  const ownerKey = (pageId: string, nodeId: string): string =>
    `${pageId}\u0000${nodeId}`;
  const resolvesToRemovedSource = (pageId: string, nodeId: string): boolean => {
    const resolved = components.resolveComponentSet({ pageId, nodeId });
    return (
      resolved?.address.pageId === sourcePageId &&
      removal.has(resolved.address.nodeId)
    );
  };
  // A value the instance's set does not declare is kept, yet a slot bound to
  // that property follows it: losing its target changes what the slot renders.
  const namesRemoved = (value: unknown): boolean =>
    typeof value === 'string' && removal.has(value);
  const resolveOwnerKey = (
    consumerPageId: string,
    componentSetId: string,
  ): string | undefined => {
    const local = ownerKey(consumerPageId, componentSetId);
    if (definitionsByOwner.has(local)) return local;
    const matches = ownerKeysById.get(componentSetId) ?? [];
    return matches.length === 1 ? matches[0] : undefined;
  };

  for (const { pageId, graph, nodes } of pages) {
    for (const node of nodes) {
      if (pageId === sourcePageId && removal.has(node.id)) continue;
      const definitions = node.components.componentPropertyDefs?.definitions;
      if (definitions === undefined) continue;

      const removedDefinitionIds: string[] = [];
      const nextDefinitions = definitions.flatMap((definition) => {
        if (definition.type !== 'instanceSwap') return [definition];
        if (
          typeof definition.defaultValue === 'string' &&
          resolvesToRemovedSource(pageId, definition.defaultValue)
        ) {
          removedDefinitionIds.push(definition.id);
          return [];
        }
        const preferredValues = definition.preferredValues?.filter(
          (targetId) => !resolvesToRemovedSource(pageId, targetId),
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
        noteSourceChange(pageId, node.id);
        if (nextDefinitions.length === 0) {
          graph.removeComponent(node.id, 'componentPropertyDefs');
        } else {
          graph.updateComponent(node.id, 'componentPropertyDefs', {
            definitions: nextDefinitions,
          });
        }
      }
      const key = ownerKey(pageId, node.id);
      definitionsByOwner.set(key, nextDefinitions);
      const ownerKeys = ownerKeysById.get(node.id) ?? [];
      ownerKeys.push(key);
      ownerKeysById.set(node.id, ownerKeys);
      if (removedDefinitionIds.length > 0) {
        removedDefinitionIdsByOwner.set(key, new Set(removedDefinitionIds));
      }
      for (const definitionId of removedDefinitionIds) {
        removeDefinitionRefsFromSubtree(
          graph,
          pageId,
          node.id,
          definitionId,
          noteSourceChange,
        );
      }
    }
  }

  for (const { pageId, graph, nodes } of pages) {
    for (const node of nodes) {
      if (
        (pageId === sourcePageId && removal.has(node.id)) ||
        node.components.instance === undefined
      ) {
        continue;
      }
      const componentSetId = node.components.instance.componentSetId;
      const rootOwnerKey = resolveOwnerKey(pageId, componentSetId);
      const values = node.components.componentProperties?.values;
      if (values !== undefined) {
        if (Object.values(values).some(namesRemoved))
          noteSourceChange(pageId, node.id);
        for (const definitionId of rootOwnerKey === undefined
          ? []
          : (removedDefinitionIdsByOwner.get(rootOwnerKey) ?? [])) {
          if (Object.prototype.hasOwnProperty.call(values, definitionId)) {
            graph.removeComponentPropertyValue(node.id, definitionId);
            noteSourceChange(pageId, node.id);
          }
        }
        const definitions =
          rootOwnerKey === undefined
            ? []
            : (definitionsByOwner.get(rootOwnerKey) ?? []);
        for (const definition of definitions) {
          if (definition.type !== 'instanceSwap') continue;
          const value = values[definition.id];
          if (
            typeof value === 'string' &&
            resolvesToRemovedSource(pageId, value)
          ) {
            graph.removeComponentPropertyValue(node.id, definition.id);
            noteSourceChange(pageId, node.id);
          }
        }
      }

      const overrides = node.components.instanceOverrides?.properties;
      if (overrides === undefined) continue;
      const nextOverrides = overrides.filter((override) => {
        if (
          override.property.kind !== 'component-field' ||
          override.property.component !== 'componentProperties' ||
          override.property.path[0] !== 'values' ||
          override.property.path.length !== 2
        ) {
          return true;
        }
        if (
          override.value.kind === 'value' &&
          namesRemoved(override.value.value)
        )
          noteSourceChange(pageId, node.id);
        const target =
          override.layerPath.length === 0
            ? node
            : resolveInstanceLayer({
                pageId,
                graph,
                components,
                instanceId: node.id,
                layerPath: override.layerPath,
              })?.node;
        const ownerId = target?.components.instance?.componentSetId;
        if (ownerId === undefined) return true;
        const key = resolveOwnerKey(pageId, ownerId);
        if (key === undefined) return true;
        const definitionId = override.property.path[1];
        if (removedDefinitionIdsByOwner.get(key)?.has(definitionId)) {
          return false;
        }
        const definition = definitionsByOwner
          .get(key)
          ?.find((candidate) => candidate.id === definitionId);
        return !(
          definition?.type === 'instanceSwap' &&
          override.value.kind === 'value' &&
          typeof override.value.value === 'string' &&
          resolvesToRemovedSource(pageId, override.value.value)
        );
      });
      if (nextOverrides.length !== overrides.length) {
        graph.updateComponent(node.id, 'instanceOverrides', {
          properties: nextOverrides,
        });
        noteSourceChange(pageId, node.id);
      }
    }
  }
}

function isDependentInstance(
  node: BaseNode,
  removal: ReadonlySet<string>,
  includedInRemoval: boolean,
): boolean {
  if (includedInRemoval || !hasComponent(node, 'instance')) return false;
  const { componentSetId, variantId } = node.components.instance;
  return removal.has(componentSetId) || removal.has(variantId);
}

function newlyMaterializedDependentInstances(
  graph: SceneGraphLike,
  detachedRootId: string,
  removal: ReadonlySet<string>,
  sourcePage: boolean,
): BaseNode[] {
  const dependents: BaseNode[] = [];
  const pending = [...graph.getChildIdsLive(detachedRootId)];
  for (let index = 0; index < pending.length; index++) {
    const node = graph.getNodeLive(pending[index]!);
    if (node === undefined) continue;
    if (
      isDependentInstance(node, removal, sourcePage && removal.has(node.id))
    ) {
      dependents.push(node);
    }
    pending.push(...graph.getChildIdsLive(node.id));
  }
  return dependents;
}

/** The removed variants a detached copy sits in, innermost first. */
interface DetachedSources {
  readonly variantKey: string;
  readonly outer: DetachedSources | undefined;
}

interface PendingInstance {
  readonly pageId: string;
  readonly nodeId: string;
  /** Set for a copy that detaching another instance put in the scene. */
  readonly inside?: DetachedSources;
}

function isInsideVariant(
  sources: DetachedSources | undefined,
  variantKey: string,
): boolean {
  for (let source = sources; source; source = source.outer)
    if (source.variantKey === variantKey) return true;
  return false;
}

export interface RemoveNodesPreservingComponentInstancesInput {
  readonly pageId: string;
  readonly scenes: SceneGraphsByPage;
  readonly components: ComponentIndexReader;
  readonly nodeIds: readonly string[];
}

export interface RemoveNodesPreservingComponentInstancesResult {
  /**
   * Surviving nodes through which a slot or instance now renders another
   * source: a detached instance, a repaired default variant, swap default,
   * binding, value or override, or an instance whose property value names a
   * removed set, even one kept because its own set does not declare it.
   */
  readonly sourceChangedNodes: readonly {
    readonly pageId: string;
    readonly nodeId: string;
  }[];
}

/**
 * Remove nodes while preserving every external instance whose component source
 * is part of the deletion.
 *
 * Atomicity is owned by the caller. A preservation failure throws so the
 * surrounding workspace action can roll back every detach and removal.
 */
export function removeNodesPreservingComponentInstances(
  input: RemoveNodesPreservingComponentInstancesInput,
): RemoveNodesPreservingComponentInstancesResult {
  const graph = input.scenes.scene(input.pageId);
  for (const nodeId of input.nodeIds) {
    if (graph.getNode(nodeId) === undefined) {
      throw new Error(`Node ${nodeId} not found`);
    }
  }
  const plan = buildRemovalPlan(graph, input.nodeIds);
  const removal = plan.nodeIds;
  const pendingInstances: PendingInstance[] = [];
  const queuedInstanceIds = new Set<string>();
  const queue = (pending: PendingInstance): void => {
    const key = `${pending.pageId}\u0000${pending.nodeId}`;
    if (queuedInstanceIds.has(key)) return;
    queuedInstanceIds.add(key);
    pendingInstances.push(pending);
  };
  for (const componentSetId of plan.componentSetIds) {
    for (const address of input.components.getInstances({
      pageId: input.pageId,
      nodeId: componentSetId,
    })) {
      const instanceGraph = input.scenes.scene(address.pageId);
      const instance = instanceGraph.getNode(address.nodeId);
      if (
        instance !== undefined &&
        isDependentInstance(
          instance,
          removal,
          address.pageId === input.pageId && removal.has(address.nodeId),
        )
      ) {
        queue(address);
      }
    }
  }

  const sourceChanges = new Map<
    string,
    { readonly pageId: string; readonly nodeId: string }
  >();
  const noteSourceChange: NoteSourceChange = (pageId, nodeId) =>
    sourceChanges.set(`${pageId}\u0000${nodeId}`, { pageId, nodeId });
  withNumberedNodeNames((assignName) => {
    for (let index = 0; index < pendingInstances.length; index++) {
      const address = pendingInstances[index]!;
      const instanceGraph = input.scenes.scene(address.pageId);
      const instance = instanceGraph.getNodeLive(address.nodeId);
      if (
        instance === undefined ||
        !isDependentInstance(
          instance,
          removal,
          address.pageId === input.pageId && removal.has(address.nodeId),
        )
      ) {
        continue;
      }

      const { componentSetId, variantId } = instance.components.instance!;
      const variantKey = `${componentSetId}\u0000${variantId}`;
      if (isInsideVariant(address.inside, variantKey)) {
        // A component shown inside itself never ends, and the canvas draws
        // nothing for the repeated copy. It goes, so the detach ends too.
        const { parentId } = instance;
        instanceGraph.removeNode(instance.id);
        pruneEmptyAncestors(instanceGraph, parentId);
        continue;
      }

      // TODO(product behavior): When only the selected variant is removed, keep
      // the node as an instance, show "Missing variant", and offer "Reset to
      // default" without switching it automatically. When the whole source
      // component is removed, keep the node as an instance and offer "Restore
      // Component", recreating the component at a nearby, easy-to-find place on
      // the canvas. Automatic detach is only the temporary behavior until both
      // experiences exist.
      const failure = detachInstanceInPlace(
        {
          instancePageId: address.pageId,
          instanceGraph,
          components: input.components,
          instanceId: instance.id,
        },
        assignName,
      );
      if (failure) throw new Error(failure.message, { cause: failure.cause });
      // What it draws is now its own nodes, and so for whatever renders it.
      noteSourceChange(address.pageId, instance.id);
      const inside = { variantKey, outer: address.inside };
      for (const nested of newlyMaterializedDependentInstances(
        instanceGraph,
        instance.id,
        removal,
        address.pageId === input.pageId,
      )) {
        queue({ pageId: address.pageId, nodeId: nested.id, inside });
      }
    }
  });

  repairSurvivingSets(
    graph,
    input.pageId,
    removal,
    plan.componentSetIds,
    noteSourceChange,
  );
  // Only removed component sources can invalidate instance-swap references.
  // The removal plan includes sources nested anywhere in the removed forest.
  if (plan.componentSetIds.size > 0) {
    repairInstanceSwapReferences(
      input.scenes,
      input.components,
      input.pageId,
      removal,
      noteSourceChange,
    );
  }

  const roots = [...removal].filter((id) => {
    const parentId = graph.getNode(id)?.parentId;
    return (
      parentId === null || parentId === undefined || !removal.has(parentId)
    );
  });
  const parentIds = new Set(
    roots.map((id) => graph.getNode(id)?.parentId ?? null),
  );
  // The plan already includes every descendant. Remove each entry once and
  // publish the forest as one change; pruning reads live, pending children.
  graph.batchUpdate(() => {
    for (const id of removal) graph.removeNodeOnly(id);
    for (const parentId of parentIds) pruneEmptyAncestors(graph, parentId);
  });
  return {
    sourceChangedNodes: [...sourceChanges.values()].filter(
      ({ pageId, nodeId }) =>
        input.scenes.scene(pageId).getNode(nodeId) !== undefined,
    ),
  };
}
