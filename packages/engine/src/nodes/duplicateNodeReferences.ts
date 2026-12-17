import type {
  ComponentLayerId,
  ComponentLayerPath,
  InstanceOverridesComponent,
  InstancePropertyOverride,
} from '../scene/componentIdentity';
import type { PropertyTarget } from './propertySchema/types';
import type {
  CloneIdentityContext,
  ComponentLayerIdentityScope,
} from './cloneMode';
import type {
  BaseNode,
  ComponentPropertiesComponent,
  ComponentPropertyDef,
  ComponentPropertyDefsComponent,
  ComponentPropertyType,
  ComponentSetComponent,
  InstanceComponent,
  NodeComponents,
} from './types';
import { remapBehaviorNodeRefs, type BehaviorComponent } from './behavior';
import {
  remapPrototypeInteractionsValue,
  remapPrototypeTargets,
} from './prototype';

/**
 * One source node and its structural copy. A variant that becomes an instance
 * gets no entry: nothing may point at an instance as a component definition.
 */
export interface ClonedNode {
  readonly sourceId: string;
  readonly clone: BaseNode;
}

/**
 * Everything one duplicate renamed. Each slot is rewritten by a lookup in the
 * map matching its type; an id found in none names something outside the copy.
 */
export interface DuplicateIdentityMaps {
  /** Source node id → the id of its copy, for every node structurally cloned. */
  readonly structuralNodeIds: ReadonlyMap<string, string>;
  /**
   * Copied ComponentSets only. Paired with {@link componentPropertyTypes}
   * because node ids are short numerals a text value like `"12"` can equal.
   */
  readonly componentSetIds: ReadonlyMap<string, string>;
  /**
   * Source ComponentSet id → (def id → declared type). A def missing here
   * (set not copied, or nested-instance override) is never rewritten.
   */
  readonly componentPropertyTypes: ReadonlyMap<
    string,
    ReadonlyMap<string, ComponentPropertyType>
  >;
  /**
   * Source ComponentSet id → (source layer id → regenerated layer id);
   * layer ids are only unique within a family.
   */
  readonly componentLayerIds: ReadonlyMap<
    ComponentLayerIdentityScope,
    ReadonlyMap<ComponentLayerId, ComponentLayerId>
  >;
  /**
   * Layer ids exactly one copied family regenerated, for path segments past the
   * first. Known gap: a segment in an UNCOPIED family sharing the id is wrongly
   * re-addressed; fixing it needs the component tree.
   */
  readonly unscopedComponentLayerIds: ReadonlyMap<
    ComponentLayerId,
    ComponentLayerId
  >;
}

/**
 * Collect the identity maps. Pass every clone of the WHOLE operation: a
 * reference is only followed when its target is in this collection.
 */
export function collectDuplicateIdentityMaps(
  cloned: Iterable<ClonedNode>,
  identity: CloneIdentityContext,
): DuplicateIdentityMaps {
  const structuralNodeIds = new Map<string, string>();
  const componentSetIds = new Map<string, string>();
  const componentPropertyTypes = new Map<
    string,
    Map<string, ComponentPropertyType>
  >();
  for (const { sourceId, clone } of cloned) {
    structuralNodeIds.set(sourceId, clone.id);
    if (clone.components.componentSet !== undefined) {
      componentSetIds.set(sourceId, clone.id);
    }
    // Definitions live on the ComponentSet node itself, so this node's source
    // id IS the set the defs belong to.
    const definitions = clone.components.componentPropertyDefs?.definitions;
    if (definitions !== undefined) {
      componentPropertyTypes.set(
        sourceId,
        new Map(
          definitions.map((definition) => [definition.id, definition.type]),
        ),
      );
    }
  }

  const componentLayerIds = new Map<
    ComponentLayerIdentityScope,
    Map<ComponentLayerId, ComponentLayerId>
  >();
  const unscoped = new Map<ComponentLayerId, ComponentLayerId>();
  const ambiguous = new Set<ComponentLayerId>();
  for (const {
    scope,
    sourceId,
    resultId,
  } of identity.regeneratedComponentLayerIds()) {
    let byScope = componentLayerIds.get(scope);
    if (byScope === undefined) {
      byScope = new Map();
      componentLayerIds.set(scope, byScope);
    }
    byScope.set(sourceId, resultId);

    const existing = unscoped.get(sourceId);
    if (existing !== undefined && existing !== resultId) {
      ambiguous.add(sourceId);
    } else {
      unscoped.set(sourceId, resultId);
    }
  }
  for (const sourceId of ambiguous) unscoped.delete(sourceId);

  return {
    structuralNodeIds,
    componentSetIds,
    componentPropertyTypes,
    componentLayerIds,
    unscopedComponentLayerIds: unscoped,
  };
}

/**
 * Point one clone's component references (parent, set, variant, overrides,
 * swap defs and values, declared behavior refs, prototype targets) at the copies; outside references stay put. Returns
 * `node` itself when nothing changed; never deep-copies.
 */
export function rewriteDuplicateNodeReferences(
  node: BaseNode,
  maps: DuplicateIdentityMaps,
): BaseNode {
  const source = node.components;

  const parentId =
    node.parentId === null
      ? null
      : (maps.structuralNodeIds.get(node.parentId) ?? node.parentId);
  const componentSet = rewriteComponentSet(source.componentSet, maps);
  const behavior = rewriteBehavior(source.behavior, maps);
  const prototype =
    source.prototype === undefined
      ? undefined
      : remapPrototypeTargets(source.prototype, (frameId) =>
          maps.structuralNodeIds.get(frameId),
        );
  const instance = rewriteInstance(source.instance, maps);
  const instanceOverrides = rewriteInstanceOverrides(
    source.instanceOverrides,
    source.instance,
    maps,
  );
  const componentPropertyDefs = rewriteComponentPropertyDefs(
    source.componentPropertyDefs,
    maps,
  );
  const componentProperties = rewriteComponentProperties(
    source.componentProperties,
    source.instance?.componentSetId,
    maps,
  );

  if (
    parentId === node.parentId &&
    behavior === source.behavior &&
    prototype === source.prototype &&
    componentSet === source.componentSet &&
    instance === source.instance &&
    instanceOverrides === source.instanceOverrides &&
    componentPropertyDefs === source.componentPropertyDefs &&
    componentProperties === source.componentProperties
  ) {
    return node;
  }

  // Assign only what changed: a rewriter returns the identical reference when
  // its component is absent, so an untouched component is never re-introduced
  // as an explicit `undefined` key.
  const components: NodeComponents = { ...source };
  if (behavior !== source.behavior) components.behavior = behavior;
  if (prototype !== source.prototype) components.prototype = prototype;
  if (componentSet !== source.componentSet) {
    components.componentSet = componentSet;
  }
  if (instance !== source.instance) components.instance = instance;
  if (instanceOverrides !== source.instanceOverrides) {
    components.instanceOverrides = instanceOverrides;
  }
  if (componentPropertyDefs !== source.componentPropertyDefs) {
    components.componentPropertyDefs = componentPropertyDefs;
  }
  if (componentProperties !== source.componentProperties) {
    components.componentProperties = componentProperties;
  }
  return { ...node, parentId, components };
}

function rewriteBehavior(
  behavior: BehaviorComponent | undefined,
  maps: DuplicateIdentityMaps,
): BehaviorComponent | undefined {
  if (behavior === undefined) return behavior;
  let changed = false;
  const entries = behavior.entries.map((entry) => {
    if (entry.nodeRefs === undefined) return entry;
    const nodeRefs = remapBehaviorNodeRefs(entry.nodeRefs, (id) =>
      maps.structuralNodeIds.get(id),
    );
    if (nodeRefs === entry.nodeRefs) return entry;
    changed = true;
    return { ...entry, nodeRefs };
  });
  return changed ? { ...behavior, entries } : behavior;
}

function rewriteComponentSet(
  componentSet: ComponentSetComponent | undefined,
  maps: DuplicateIdentityMaps,
): ComponentSetComponent | undefined {
  if (componentSet === undefined) return componentSet;
  const defaultVariantId =
    maps.structuralNodeIds.get(componentSet.defaultVariantId) ??
    componentSet.defaultVariantId;
  return defaultVariantId === componentSet.defaultVariantId
    ? componentSet
    : { ...componentSet, defaultVariantId };
}

function rewriteInstance(
  instance: InstanceComponent | undefined,
  maps: DuplicateIdentityMaps,
): InstanceComponent | undefined {
  if (instance === undefined) return instance;
  const componentSetId =
    maps.structuralNodeIds.get(instance.componentSetId) ??
    instance.componentSetId;
  const variantId =
    maps.structuralNodeIds.get(instance.variantId) ?? instance.variantId;
  return componentSetId === instance.componentSetId &&
    variantId === instance.variantId
    ? instance
    : { ...instance, componentSetId, variantId };
}

function rewriteInstanceOverrides(
  overrides: InstanceOverridesComponent | undefined,
  instance: InstanceComponent | undefined,
  maps: DuplicateIdentityMaps,
): InstanceOverridesComponent | undefined {
  if (overrides === undefined) return overrides;
  // Pre-rewrite set id: the layer maps are keyed by source ids.
  const rootScope = instance?.componentSetId;
  let changed = false;
  const properties = overrides.properties.map((override) => {
    const rewritten = rewriteOverride(override, rootScope, maps);
    if (rewritten !== override) changed = true;
    return rewritten;
  });
  return changed ? { properties } : overrides;
}

function rewriteOverride(
  override: InstancePropertyOverride,
  rootScope: string | undefined,
  maps: DuplicateIdentityMaps,
): InstancePropertyOverride {
  const layerPath = rewriteLayerPath(override.layerPath, rootScope, maps);
  const value = rewriteOverrideValue(override, rootScope, maps);
  if (layerPath === override.layerPath && value === override.value) {
    return override;
  }
  // `property` is unchanged, so `value` still matches it; the union can't say.
  return { ...override, layerPath, value } as InstancePropertyOverride;
}

/**
 * Segment 0 uses the instance's own family only. Later segments use the
 * unscoped union and are left alone when the id is ambiguous across families.
 */
function rewriteLayerPath(
  layerPath: ComponentLayerPath,
  rootScope: string | undefined,
  maps: DuplicateIdentityMaps,
): ComponentLayerPath {
  let changed = false;
  const rewritten = layerPath.map((segment, index) => {
    const next =
      index === 0 && rootScope !== undefined
        ? (maps.componentLayerIds.get(rootScope)?.get(segment) ?? segment)
        : (maps.unscopedComponentLayerIds.get(segment) ?? segment);
    if (next !== segment) changed = true;
    return next;
  });
  return changed ? rewritten : layerPath;
}

function rewriteOverrideValue(
  override: InstancePropertyOverride,
  rootScope: string | undefined,
  maps: DuplicateIdentityMaps,
): InstancePropertyOverride['value'] {
  const value = override.value;
  if (value.kind !== 'value') return value;
  // An instance's own prototype is a root override; its targets follow the
  // copy exactly as a concrete node's do.
  if (
    override.property.kind === 'component-field' &&
    override.property.component === 'prototype' &&
    override.property.path[0] === 'interactions'
  ) {
    const interactions = remapPrototypeInteractionsValue(value.value, (id) =>
      maps.structuralNodeIds.get(id),
    );
    return interactions === value.value
      ? value
      : ({
          ...value,
          value: interactions,
        } as InstancePropertyOverride['value']);
  }
  // Only a root-path override's def owner is known; nested ones are left alone.
  const propertyOwnerSetId =
    override.layerPath.length === 0 ? rootScope : undefined;
  const referenced = rewrittenReference(
    override.property,
    value.value,
    propertyOwnerSetId,
    maps,
  );
  if (referenced === null) return value;
  return { ...value, value: referenced } as InstancePropertyOverride['value'];
}

/**
 * The copied target of a reference-valued override payload, or `null` when the
 * payload is not a reference or names something outside the copy.
 */
function rewrittenReference(
  property: PropertyTarget,
  value: unknown,
  propertyOwnerSetId: string | undefined,
  maps: DuplicateIdentityMaps,
): string | null {
  if (typeof value !== 'string') return null;
  const map = referenceMapFor(property, propertyOwnerSetId, maps);
  if (map === null) return null;
  const rewritten = map.get(value);
  return rewritten === undefined || rewritten === value ? null : rewritten;
}

/** Which vocabulary a property target's value is written in, if any. */
function referenceMapFor(
  property: PropertyTarget,
  propertyOwnerSetId: string | undefined,
  maps: DuplicateIdentityMaps,
): ReadonlyMap<string, string> | null {
  if (property.kind !== 'component-field') return null;
  switch (property.component) {
    case 'instance':
      // Both fields of an instance are node ids by type.
      return property.path[0] === 'componentSetId' ||
        property.path[0] === 'variantId'
        ? maps.structuralNodeIds
        : null;
    case 'componentSet':
      return property.path[0] === 'defaultVariantId'
        ? maps.structuralNodeIds
        : null;
    case 'componentProperties': {
      // Only an instanceSwap def's value is a reference; `['values']` is not.
      const defId = property.path[1];
      return defId !== undefined &&
        isInstanceSwapDef(maps, propertyOwnerSetId, defId)
        ? maps.componentSetIds
        : null;
    }
    default:
      return null;
  }
}

function rewriteComponentPropertyDefs(
  defs: ComponentPropertyDefsComponent | undefined,
  maps: DuplicateIdentityMaps,
): ComponentPropertyDefsComponent | undefined {
  if (defs === undefined) return defs;
  let changed = false;
  const definitions = defs.definitions.map((definition) => {
    const rewritten = rewriteComponentPropertyDef(definition, maps);
    if (rewritten !== definition) changed = true;
    return rewritten;
  });
  return changed ? { definitions } : defs;
}

function rewriteComponentPropertyDef(
  definition: ComponentPropertyDef,
  maps: DuplicateIdentityMaps,
): ComponentPropertyDef {
  // A text def's default is user content and must never be re-pointed.
  if (definition.type !== 'instanceSwap') return definition;
  const defaultValue =
    typeof definition.defaultValue === 'string'
      ? (maps.componentSetIds.get(definition.defaultValue) ??
        definition.defaultValue)
      : definition.defaultValue;
  const preferredValues = definition.preferredValues?.map(
    (id) => maps.componentSetIds.get(id) ?? id,
  );
  const preferredChanged =
    preferredValues !== undefined &&
    preferredValues.some(
      (id, index) => id !== definition.preferredValues?.[index],
    );
  if (defaultValue === definition.defaultValue && !preferredChanged) {
    return definition;
  }
  const rewritten: ComponentPropertyDef = { ...definition, defaultValue };
  if (preferredChanged) rewritten.preferredValues = preferredValues;
  return rewritten;
}

/**
 * Re-point instance-swap values only; `ownerSetId` declares the defs. Text
 * values are never touched, however id-shaped.
 */
function rewriteComponentProperties(
  properties: ComponentPropertiesComponent | undefined,
  ownerSetId: string | undefined,
  maps: DuplicateIdentityMaps,
): ComponentPropertiesComponent | undefined {
  if (properties === undefined) return properties;
  let changed = false;
  const values: Record<string, string | boolean> = {};
  for (const [defId, value] of Object.entries(properties.values)) {
    const next =
      typeof value === 'string' && isInstanceSwapDef(maps, ownerSetId, defId)
        ? (maps.componentSetIds.get(value) ?? value)
        : value;
    if (next !== value) changed = true;
    values[defId] = next;
  }
  return changed ? { values } : properties;
}

/**
 * Whether `defId` on `ownerSetId` is an instanceSwap def; `false` when the set
 * is unknown or was not copied.
 */
function isInstanceSwapDef(
  maps: DuplicateIdentityMaps,
  ownerSetId: string | undefined,
  defId: string,
): boolean {
  if (ownerSetId === undefined) return false;
  return (
    maps.componentPropertyTypes.get(ownerSetId)?.get(defId) === 'instanceSwap'
  );
}
