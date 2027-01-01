import {
  withNumberedNodeNames,
  type NodeNameAssigner,
} from './assignNumberedNodeNames';
import { textRangeReferenceForTarget } from '../scene/resolveSceneTarget';
import type { NodeGeometryResize } from '../geometry';
import { cloneNode } from '../nodes/clone';
import { hasComponent } from '../nodes/guards';
import { materializePropertyOverrideOnNode } from '../nodes/propertySchema/accessors';
import { editDetachedTextBody } from '../nodes/text/textBody';
import type {
  BaseNode,
  ComponentPropertyDef,
  NodeComponents,
} from '../nodes/types';
import type {
  ComponentIndexReader,
  ComponentSourceScene,
  ResolvedComponentSet,
} from '../scene/ComponentIndexReader';
import {
  type ComponentLayerPath,
  type ComponentLayerId,
  type InstancePropertyOverride,
} from '../scene/componentIdentity';
import { deepCloneSubtree } from '../scene/componentHelpers';
import {
  resolveBoundVisibility,
  resolveComponentPropertyValue,
  resolveTextOverride,
} from '../scene/componentProperties';
import {
  isComponentLayerPathPrefix,
  isConcreteInstanceSourceProperty,
  joinInstancePropertyOverrides,
  materializeInstancePropertyOverrides,
  removeInstancePropertyOverride,
} from '../scene/instanceOverrideStorage';
import { COMPONENT_PREFIXES } from '../scene/keys';
import {
  createInstanceLayerLookup,
  resolveEffectiveInstanceRoot,
  resolveInstanceTree,
} from '../scene/resolvedInstanceTree';
import {
  COLLECTION_KEYS,
  type CollectionKey,
  type SceneGraphLike,
} from '../scene/SceneGraphLike';

export interface DetachInstanceFailure {
  readonly code: 'not-instance' | 'no-variant' | 'detach-instance-failed';
  readonly message: string;
  readonly cause?: unknown;
}

export interface DetachInstanceInput {
  readonly instancePageId: string;
  readonly instanceGraph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  readonly instanceId: string;
}

interface ResolvedDetachInstanceInput extends DetachInstanceInput {
  readonly source: ResolvedComponentSet;
  readonly sourceGraph: ComponentSourceScene;
}

const COMPONENT_SYSTEM_KEYS = new Set<keyof NodeComponents>([
  'componentSet',
  'componentVariant',
  'componentLayer',
  'instance',
  'instanceOverrides',
  'componentPropertyDefs',
  'componentPropertyRefs',
  'componentProperties',
]);

const ROOT_INHERITED_KEYS = new Set<keyof NodeComponents>([
  'children',
  'cornerRadius',
  'cornerSmoothing',
]);

function materializeComponentPropertyRefs(
  input: ResolvedDetachInstanceInput,
  outerInstance: BaseNode,
  definitions: readonly ComponentPropertyDef[],
  clone: BaseNode,
): void {
  const refs = clone.components.componentPropertyRefs;
  if (refs === undefined) return;

  const visible = resolveBoundVisibility(clone, outerInstance, definitions);
  if (visible !== undefined) {
    clone.components.appearance.visible = visible;
    // The property decides over what a nested instance keeps on itself.
    const kept = clone.components.instanceOverrides?.properties;
    if (kept !== undefined)
      clone.components.instanceOverrides = {
        properties: removeInstancePropertyOverride(kept, [], {
          kind: 'component-field',
          component: 'appearance',
          path: ['visible'],
        }),
      };
  }

  if (refs.characters !== undefined && clone.components.text !== undefined) {
    const characters = resolveTextOverride(outerInstance, clone, definitions);
    if (characters !== null) {
      // The clone is a detached value until it is added to the graph.
      editDetachedTextBody(clone.components.text.doc, (body) =>
        body.materializeTextOverride(characters),
      );
    }
  }

  if (
    refs.mainComponent !== undefined &&
    clone.components.instance !== undefined
  ) {
    const targetId = resolveComponentPropertyValue(
      outerInstance,
      refs.mainComponent,
      definitions,
    );
    const target =
      typeof targetId === 'string'
        ? input.components.resolveComponentSet({
            pageId: input.source.address.pageId,
            nodeId: targetId,
          })
        : undefined;
    if (target?.node.components.componentSet !== undefined) {
      clone.components.instance.componentSetId = target.node.id;
      clone.components.instance.variantId =
        target.node.components.componentSet.defaultVariantId;
    }
  }

  delete clone.components.componentPropertyRefs;
}

function logicalPathWithinVariant(
  graph: Pick<ComponentSourceScene, 'getNode'>,
  variantId: string,
  node: BaseNode,
): ComponentLayerPath | undefined {
  if (node.components.componentLayer === undefined) return undefined;
  const path: ComponentLayerId[] = [];
  const visited = new Set<string>();
  let current: BaseNode | undefined = node;
  while (current && current.id !== variantId) {
    if (visited.has(current.id)) return undefined;
    visited.add(current.id);
    const logicalId = current.components.componentLayer?.id;
    if (logicalId !== undefined) path.unshift(logicalId);
    current = current.parentId ? graph.getNode(current.parentId) : undefined;
  }
  return current?.id === variantId ? path : undefined;
}

function materializeNestedInstanceOverrides(
  input: ResolvedDetachInstanceInput,
  source: BaseNode,
  clone: BaseNode,
  prefix: ComponentLayerPath,
  outerOverrides: readonly InstancePropertyOverride[],
): BaseNode {
  let effective = clone;
  const outer: InstancePropertyOverride[] = [];
  for (const override of outerOverrides) {
    if (!isComponentLayerPathPrefix(prefix, override.layerPath)) continue;
    const layerPath = override.layerPath.slice(prefix.length);
    if (layerPath.length === 0 && isConcreteInstanceSourceProperty(override)) {
      effective = materializePropertyOverrideOnNode(
        effective,
        override.property,
        override.value,
      );
      continue;
    }
    outer.push({ ...override, layerPath });
  }
  let lookup: ReturnType<typeof createInstanceLayerLookup> | undefined;
  return {
    ...effective,
    components: {
      ...effective.components,
      instanceOverrides: {
        properties: joinInstancePropertyOverrides(
          clone.components.instanceOverrides?.properties ?? [],
          outer,
          (path) => {
            // The original instance still has the document its marks were anchored to.
            lookup ??= createInstanceLayerLookup({
              graph: input.sourceGraph,
              pageId: input.source.address.pageId,
              instanceId: source.id,
              components: input.components,
            });
            const layer = lookup(path);
            return layer && textRangeReferenceForTarget(layer);
          },
        ),
      },
    },
  };
}

/** The box an occurrence stands at, with the vertices baked for it. */
type OccurrenceGeometry = Pick<BaseNode['components'], 'transform'> &
  NodeGeometryResize;

function occurrenceGeometryOf({
  components: { transform, path, points },
}: BaseNode): OccurrenceGeometry {
  return { transform, ...(path && { path }), ...(points && { points }) };
}

function materializeDetachedClone(
  input: ResolvedDetachInstanceInput,
  variantId: string,
  outerInstance: BaseNode,
  definitions: readonly ComponentPropertyDef[],
  source: BaseNode,
  clone: BaseNode,
  overrides: readonly InstancePropertyOverride[],
  occurrenceGeometry: ReadonlyMap<string, OccurrenceGeometry>,
): BaseNode {
  materializeComponentPropertyRefs(input, outerInstance, definitions, clone);
  const layerPath = logicalPathWithinVariant(
    input.sourceGraph,
    variantId,
    source,
  );
  let effective = clone;
  if (layerPath !== undefined) {
    effective = hasComponent(clone, 'instance')
      ? materializeNestedInstanceOverrides(
          input,
          source,
          clone,
          layerPath,
          overrides,
        )
      : materializeInstancePropertyOverrides(clone, layerPath, overrides);
    const geometry = occurrenceGeometry.get(source.id);
    if (geometry !== undefined) {
      effective = {
        ...effective,
        components: { ...effective.components, ...geometry },
      };
    }
  }
  const components = { ...effective.components };
  delete components.componentLayer;
  delete components.componentPropertyRefs;
  return { ...effective, components };
}

function cloneDetachedChildren(
  input: ResolvedDetachInstanceInput,
  variant: BaseNode,
  outerInstance: BaseNode,
  definitions: readonly ComponentPropertyDef[],
  overrides: readonly InstancePropertyOverride[],
  occurrenceGeometry: ReadonlyMap<string, OccurrenceGeometry>,
): BaseNode[][] {
  return input.sourceGraph.getChildIds(variant.id).map((childId) => {
    const source = input.sourceGraph.getNode(childId);
    if (source === undefined) return [];
    const sources = [source, ...input.sourceGraph.getDescendants(childId)];
    const clones = deepCloneSubtree(input.sourceGraph, childId, 'independent');
    return clones.map((clone, index) =>
      materializeDetachedClone(
        input,
        variant.id,
        outerInstance,
        definitions,
        sources[index]!,
        clone,
        overrides,
        occurrenceGeometry,
      ),
    );
  });
}

/** Pure canonical appearance snapshot shared by detach and local component materialization. */
export function materializeInstanceRoot(
  instance: BaseNode,
  variant: BaseNode,
  overrides: readonly InstancePropertyOverride[],
): BaseNode {
  const variantSnapshot = cloneNode(variant, 'independent');
  const instanceSnapshot = cloneNode(instance, 'independent');
  const components: NodeComponents = {
    ...variantSnapshot.components,
    transform: instanceSnapshot.components.transform,
    appearance: instanceSnapshot.components.appearance,
  };

  for (const key of ROOT_INHERITED_KEYS) {
    const resolved = instanceSnapshot.components[key];
    if (resolved === undefined) delete components[key];
    else Reflect.set(components, key, resolved);
  }

  for (const key of COMPONENT_PREFIXES) {
    if (
      key === 'transform' ||
      key === 'appearance' ||
      ROOT_INHERITED_KEYS.has(key) ||
      COMPONENT_SYSTEM_KEYS.has(key) ||
      key === 'valueSources'
    ) {
      continue;
    }
    const own = instanceSnapshot.components[key];
    if (own !== undefined) Reflect.set(components, key, own);
  }

  const sources = {
    ...(variantSnapshot.components.valueSources?.sources ?? {}),
    ...(instanceSnapshot.components.valueSources?.sources ?? {}),
  };
  if (Object.keys(sources).length > 0) components.valueSources = { sources };
  else delete components.valueSources;

  for (const key of COMPONENT_SYSTEM_KEYS) delete components[key];
  const effective = materializeInstancePropertyOverrides(
    {
      id: instance.id,
      type: instance.type,
      name: instance.name,
      parentId: instance.parentId,
      components,
    },
    [],
    overrides,
  );
  const detachedComponents = { ...effective.components };
  for (const key of COMPONENT_SYSTEM_KEYS) delete detachedComponents[key];
  return { ...effective, components: detachedComponents };
}

function collectionItems<Key extends CollectionKey>(node: BaseNode, key: Key) {
  const component = node.components[key];
  return component === undefined
    ? undefined
    : (component as Record<Key, readonly unknown[]>)[key];
}

function replaceNodeState(
  graph: SceneGraphLike,
  nodeId: string,
  next: BaseNode,
): void {
  graph.updateNode(nodeId, { name: next.name });
  const current = graph.getNodeLive(nodeId);
  if (current === undefined)
    throw new Error('instance disappeared during detach');
  graph.updateComponent(nodeId, 'transform', next.components.transform);
  graph.updateComponent(nodeId, 'appearance', next.components.appearance);
  for (const key of COLLECTION_KEYS) {
    if (current.components[key] !== undefined)
      graph.removeComponent(nodeId, key);
    const items = collectionItems(next, key);
    if (items !== undefined) {
      graph.replaceCollectionItems(nodeId, key, items as never);
    }
  }
  for (const key of COMPONENT_PREFIXES) {
    if (
      key === 'transform' ||
      key === 'appearance' ||
      (COLLECTION_KEYS as readonly string[]).includes(key)
    ) {
      continue;
    }
    if (current.components[key] !== undefined)
      graph.removeComponent(nodeId, key);
    const component = next.components[key];
    if (component !== undefined) {
      graph.updateComponent(nodeId, key, component as never);
    }
  }
}

/**
 * Detach one instance in place without opening a transaction boundary.
 *
 * The caller owns atomicity so this mutation can participate in a larger user
 * action such as deleting a component source and preserving all of its live
 * instances in the same undo step.
 */
export function detachInstanceInPlace(
  input: DetachInstanceInput,
  assignName?: NodeNameAssigner,
): DetachInstanceFailure | null {
  if (assignName === undefined) {
    return withNumberedNodeNames((assign) =>
      detachInstanceInPlace(input, assign),
    );
  }
  const { instanceGraph: graph, instanceId } = input;
  try {
    const instance = graph.getNodeLive(instanceId);
    if (!instance || !hasComponent(instance, 'instance')) {
      return { code: 'not-instance', message: 'node is not an instance' };
    }

    const effectiveRoot = resolveEffectiveInstanceRoot({
      pageId: input.instancePageId,
      components: input.components,
      rootInstance: instance,
    });
    const source = effectiveRoot.source;
    if (source === undefined) {
      return { code: 'no-variant', message: 'component source not found' };
    }
    const resolvedInput: ResolvedDetachInstanceInput = {
      ...input,
      source,
      sourceGraph: source.scene,
    };

    const variant = input.components.getVariant({
      pageId: source.address.pageId,
      componentSetId: source.address.nodeId,
      variantId: instance.components.instance.variantId,
    });
    if (!variant || !hasComponent(variant, 'children')) {
      return { code: 'no-variant', message: 'active variant not found' };
    }

    const overrides = instance.components.instanceOverrides?.properties ?? [];
    const occurrence = resolveInstanceTree({
      pageId: input.instancePageId,
      graph,
      components: input.components,
      instanceId,
      repeatedComponents: 'omit',
    });
    if (occurrence === undefined) {
      return {
        code: 'detach-instance-failed',
        message: 'instance layout projection did not converge',
      };
    }
    const effectiveOwner = occurrence.root.node;
    // Detach clones this variant's physical layers. Several can share the
    // same override path, and nested definitions can reuse IDs on other pages.
    const occurrenceGeometry = new Map<string, OccurrenceGeometry>();
    for (const layer of occurrence.layers) {
      if (
        layer.enclosingComponent.pageId === source.address.pageId &&
        layer.enclosingComponent.nodeId === source.address.nodeId
      )
        occurrenceGeometry.set(
          layer.sourceNode.id,
          occurrenceGeometryOf(layer.node),
        );
    }
    const definitions =
      source.node.components.componentPropertyDefs?.definitions ?? [];
    const materializedChildren = cloneDetachedChildren(
      resolvedInput,
      variant,
      effectiveOwner,
      definitions,
      overrides,
      occurrenceGeometry,
    );
    const root = materializeInstanceRoot(effectiveOwner, variant, []);

    graph.batchUpdate(() => {
      replaceNodeState(graph, instanceId, root);
      for (const clones of materializedChildren) {
        for (const node of clones) assignName(graph, node);
      }
      for (const clones of materializedChildren) {
        if (clones.length === 0) continue;
        clones[0]!.parentId = null;
        graph.addNode(clones[0]!, instanceId);
        for (let index = 1; index < clones.length; index++) {
          graph.addNode(clones[index]!, clones[index]!.parentId);
        }
      }
    });
    return null;
  } catch (cause) {
    return {
      code: 'detach-instance-failed',
      message: cause instanceof Error ? cause.message : String(cause),
      cause,
    };
  }
}
