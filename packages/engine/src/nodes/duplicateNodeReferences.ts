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

/**
 * One source node and the copy that was made of it.
 *
 * "Structural" is the operative word: this is a node that was actually CLONED,
 * so it is a legitimate target for a reference that used to name the source. A
 * duplicate whose semantic RESULT is a different kind of thing — a variant
 * dragged out of its set becomes an instance of it — produces no entry here,
 * because nothing may point at an instance as if it were a component
 * definition.
 */
export interface ClonedNode {
  readonly sourceId: string;
  readonly clone: BaseNode;
}

/**
 * Everything one duplicate operation renamed, in the four vocabularies its
 * references are written in.
 *
 * A rewrite is a lookup in exactly one of these, chosen by the TYPE of the
 * slot being rewritten — never a string replacement over serialized data. An
 * id that is in none of them names something outside the copy and is left
 * exactly as it is, which is what keeps a duplicated instance an instance of
 * the same component.
 */
export interface DuplicateIdentityMaps {
  /** Source node id → the id of its copy, for every node structurally cloned. */
  readonly structuralNodeIds: ReadonlyMap<string, string>;
  /**
   * The subset of {@link structuralNodeIds} whose source carries a
   * `componentSet` component.
   *
   * Needed because two reference slots are plain `string`s that may equally
   * hold user content: a component property's value and an instance-swap
   * default are `string | boolean`. Only a value naming a copied COMPONENT SET
   * can be a component reference, so this — and never the general node map —
   * answers them.
   *
   * It narrows the target; it does not establish that the slot holds a
   * reference AT ALL. That is {@link componentPropertyTypes}'s job, and both
   * are required: node ids are `"1"`, `"2"`, `"12"` (see `generateId`), so a
   * text property reading `"12"` — a count, a step number, a price — is
   * string-equal to an ordinary ComponentSet id.
   */
  readonly componentSetIds: ReadonlyMap<string, string>;
  /**
   * Source ComponentSet id → (its own def id → that def's declared type).
   *
   * The only thing that says whether a `componentProperties.values` entry is a
   * component reference or user text, and it does not live on the instance
   * holding the value — it lives on the def, over on the ComponentSet. Keyed
   * by the owning set for the same reason layer ids are: a def id is unique
   * inside its own set and nowhere else.
   *
   * A def MISSING from here is never rewritten. That covers both ways a def
   * can be unknown — its set is outside the forest, or the value is reached
   * through an override addressing a nested instance whose set this pure
   * function cannot resolve — and in both cases the conservative answer is
   * also the correct one: a def whose set was not copied cannot have had its
   * swap target copied either.
   */
  readonly componentPropertyTypes: ReadonlyMap<
    string,
    ReadonlyMap<string, ComponentPropertyType>
  >;
  /**
   * Source ComponentSet id → (source layer id → regenerated layer id).
   *
   * Keyed by family because a persisted logical layer id is unique only inside
   * its own ComponentSet.
   */
  readonly componentLayerIds: ReadonlyMap<
    ComponentLayerIdentityScope,
    ReadonlyMap<ComponentLayerId, ComponentLayerId>
  >;
  /**
   * Source layer id → regenerated id, for the ids exactly ONE copied family
   * claims.
   *
   * The fallback for a path segment whose family cannot be named without
   * resolving the component tree — every segment after the first, which
   * addresses a layer inside whatever component the previous segment
   * instantiates. An id two copied families both regenerated is absent here
   * and left alone rather than guessed at.
   *
   * KNOWN GAP, and it is the price of answering without the tree. Exactly one
   * copied family claiming an id does not establish that the SEGMENT addresses
   * that family: a persisted layer id is unique only inside its own family, so
   * a segment naming a layer of an UNCOPIED family is re-addressed onto the
   * copy of an unrelated one that happens to use the same id, breaking a path
   * that used to resolve. Segment 0 cannot suffer this — its family is named
   * outright by the instance's `componentSetId`, which is exactly why it does
   * NOT use this map. Closing the gap means resolving the component tree, so it
   * belongs to a caller that has a graph rather than to this pure function.
   */
  readonly unscopedComponentLayerIds: ReadonlyMap<
    ComponentLayerId,
    ComponentLayerId
  >;
}

/**
 * Collect what one duplicate operation renamed, from the nodes it cloned and
 * the identity context it cloned them through.
 *
 * Pass every cloned node of the WHOLE operation — one subtree or a forest of
 * them. A reference is followed only when its target is in this collection, so
 * feeding it one subtree at a time is what makes a sibling's reference into
 * another copied root stay pointed at the original.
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
 * Point one clone's component references at the copies, not the originals.
 *
 * A node's parent link is far from its only reference to another node. A
 * ComponentSet names its default variant; an instance names its set and its
 * variant; an instance's overrides address logical layers by path and can
 * carry a swapped component as their VALUE; a set's instance-swap property
 * definitions name their default and preferred components; and an instance
 * resolves those properties to concrete component ids. Copying a component
 * while leaving any of these pointed at the source produces a duplicate that
 * silently renders — and follows every edit to — the ORIGINAL, which looks
 * like a copy that ignores every change made to it.
 *
 * A reference to something OUTSIDE the copy stays exactly as it is: duplicating
 * a lone instance must keep it an instance of the same component.
 *
 * Returns `node` itself when nothing referenced a copied thing, and otherwise a
 * new node sharing every component the rewrite did not touch. Nothing is
 * deep-copied here — the input is expected to be a fresh clone that already
 * owns its contents (a text component's `Y.XmlFragment` above all, which must
 * not be duplicated a second time).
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
  // The family the FIRST path segment is written in: the component this
  // instance renders. Read from the pre-rewrite instance, because the map is
  // keyed by source ids.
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
  // The `property` is untouched, so `value` still belongs to exactly the
  // `SerializedPropertyValue` of this override's own property — a correlation
  // the distributive union cannot state once the member is erased.
  return { ...override, layerPath, value } as InstancePropertyOverride;
}

/**
 * Re-address a logical layer path onto the copied families.
 *
 * The first segment names a layer of the component this instance renders, and
 * that family is known EXACTLY — it is the instance's own `componentSetId`. So
 * the first segment is answered by that family alone, and by nothing else: a
 * fallback there would let an unrelated copied family that happens to use the
 * same persisted id capture the path, re-addressing an override on a component
 * that was not even copied.
 *
 * Every later segment names a layer inside whatever component the previous
 * segment instantiates — a family that cannot be named without resolving the
 * component tree. Those fall back to the union of what the copy regenerated,
 * and the rule there is exactly this: a segment is re-addressed when the id it
 * names was regenerated by EXACTLY ONE copied family, and is left alone
 * otherwise.
 *
 * "Otherwise" is a real case, not a formality. `generateComponentLayerId` draws
 * from the same restarting counter as `generateId`, so two families genuinely
 * can persist the same layer id — which is why
 * {@link collectDuplicateIdentityMaps} tracks an `ambiguous` set and DELETES
 * such an id from the union rather than picking a winner. Leaving the segment
 * alone keeps it pointing at whatever it pointed at before; capturing it for
 * the wrong family would silently re-address an override onto a different
 * component's layer.
 *
 * The union is still a GUESS about WHICH family, and it can be wrong in the one
 * direction ambiguity does not cover — see the known gap on
 * {@link DuplicateIdentityMaps.unscopedComponentLayerIds}.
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
  // An override at the ROOT path sets a property of the instance itself, whose
  // defs belong to the set it renders. A deeper path sets one on a NESTED
  // instance, whose set cannot be named without resolving the component tree —
  // so its def type is unknown and its value is left alone.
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
      // `values[defId]` is `string | boolean`, and the def's own declared type
      // is the only thing that says which — see `componentPropertyTypes`. The
      // whole-record target `['values']` carries no def id and no string, so it
      // is not a reference slot at all.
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
  // Only an instanceSwap def's value vocabulary is component ids; a text def's
  // default is arbitrary user content and must never be re-pointed.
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
 * Re-point the instance-swap entries of one instance's resolved component
 * properties, and nothing else.
 *
 * `ownerSetId` is the instance's own `componentSetId` — the set that declares
 * every def these values are keyed by, and so the only place their types can be
 * read. A `text` entry is user content and is never touched, however
 * node-id-shaped it looks.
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
 * Whether `defId`, as declared by the ComponentSet `ownerSetId`, is the one
 * property type whose value is a component reference.
 *
 * `false` whenever the owning set is unknown or was not copied — see
 * {@link DuplicateIdentityMaps.componentPropertyTypes}.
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
