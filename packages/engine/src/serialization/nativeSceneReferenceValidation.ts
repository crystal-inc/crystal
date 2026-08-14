import type {
  NativeSceneNodeSnapshot,
  NativeSceneReadonly,
} from './nativeSceneSnapshotTypes';
import type { ComponentPropertyDef } from '../nodes/types';

type PropertyDefinition = NativeSceneReadonly<ComponentPropertyDef>;
export type ComponentPropertyDefinitionOwners = ReadonlyMap<
  string,
  readonly NativeSceneNodeSnapshot[]
>;

function definitionsOf(
  node: NativeSceneNodeSnapshot | undefined,
): readonly PropertyDefinition[] {
  return node?.components.componentPropertyDefs?.definitions ?? [];
}

function instanceDefinitions(
  main: NativeSceneNodeSnapshot,
  _byId: ReadonlyMap<string, NativeSceneNodeSnapshot>,
  _children: ReadonlyMap<string, readonly string[]>,
): readonly PropertyDefinition[] {
  return definitionsOf(main);
}

export function componentPropertyDefinitionOwnerOf(
  start: NativeSceneNodeSnapshot,
  definitionId: string,
  byId: ReadonlyMap<string, NativeSceneNodeSnapshot>,
  ownersByDefinitionId?: ComponentPropertyDefinitionOwners,
): NativeSceneNodeSnapshot | undefined {
  let current: NativeSceneNodeSnapshot | undefined = start;
  while (current) {
    if (
      definitionsOf(current).some(({ id }) => id === definitionId) &&
      current.components.componentSet
    )
      return current;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  const detachedOwners =
    ownersByDefinitionId?.get(definitionId) ??
    [...byId.values()].filter(
      (candidate) =>
        candidate.components.componentSet &&
        definitionsOf(candidate).some(({ id }) => id === definitionId),
    );
  return detachedOwners.length === 1 ? detachedOwners[0] : undefined;
}

export function indexComponentPropertyDefinitionOwners(
  nodes: Iterable<NativeSceneNodeSnapshot>,
): ComponentPropertyDefinitionOwners {
  const owners = new Map<string, NativeSceneNodeSnapshot[]>();
  for (const node of nodes) {
    if (!node.components.componentSet) continue;
    for (const definition of definitionsOf(node)) {
      const candidates = owners.get(definition.id) ?? [];
      candidates.push(node);
      owners.set(definition.id, candidates);
    }
  }
  return owners;
}

function requireDefinition(
  node: NativeSceneNodeSnapshot,
  definitionId: string,
  expectedType: PropertyDefinition['type'],
  byId: ReadonlyMap<string, NativeSceneNodeSnapshot>,
  ownersByDefinitionId: ComponentPropertyDefinitionOwners,
): void {
  const owner = componentPropertyDefinitionOwnerOf(
    node,
    definitionId,
    byId,
    ownersByDefinitionId,
  );
  const definition = definitionsOf(owner).find(({ id }) => id === definitionId);
  if (!definition)
    throw new Error(
      `Node "${node.id}" references missing component property definition "${definitionId}"`,
    );
  if (definition.type !== expectedType)
    throw new Error(
      `Node "${node.id}" component property reference "${definitionId}" must target a ${expectedType} definition`,
    );
}

export function validateNativeSceneReferenceSemantics(
  byId: ReadonlyMap<string, NativeSceneNodeSnapshot>,
  children: ReadonlyMap<string, readonly string[]>,
  ownersByDefinitionId: ComponentPropertyDefinitionOwners,
): void {
  for (const node of byId.values()) {
    const {
      componentSet,
      componentVariant,
      instance,
      componentPropertyDefs,
      instanceOverrides,
    } = node.components;
    if (componentSet) {
      const defaultVariant = byId.get(componentSet.defaultVariantId)!;
      if (
        defaultVariant.parentId !== node.id ||
        !defaultVariant.components.componentVariant
      )
        throw new Error(
          `Component set "${node.id}" default variant must be a direct variant child`,
        );
      const axes = new Map<string, (typeof componentSet.variantAxes)[number]>(
        componentSet.variantAxes.map((axis) => [axis.id, axis]),
      );
      for (const childId of children.get(node.id) ?? []) {
        const child = byId.get(childId)!;
        const variant = child.components.componentVariant;
        if (!variant) continue;
        const coordinateIds = Object.keys(variant.coordinates);
        if (
          coordinateIds.length !== axes.size ||
          coordinateIds.some((axisId) => !axes.has(axisId))
        ) {
          throw new Error(
            `Variant "${child.id}" coordinates must match its component set axes`,
          );
        }
        for (const [axisId, value] of Object.entries(variant.coordinates)) {
          if (!axes.get(axisId)!.values.includes(value))
            throw new Error(
              `Variant "${child.id}" has an unknown coordinate value`,
            );
        }
      }
    }

    if (componentVariant) {
      const parent = node.parentId ? byId.get(node.parentId) : undefined;
      if (!parent?.components.componentSet)
        throw new Error(
          `Variant "${node.id}" must be a direct child of a component set`,
        );
    }

    if (instance) {
      const main = byId.get(instance.componentSetId)!;
      const active = byId.get(instance.variantId)!;
      if (!main.components.componentSet)
        throw new Error(
          `Instance "${node.id}" component set has an invalid role`,
        );
      if (active.parentId !== main.id || !active.components.componentVariant)
        throw new Error(
          `Instance "${node.id}" variant is not a member of component set "${main.id}"`,
        );
    } else if (node.components.componentProperties) {
      throw new Error(
        `Node "${node.id}" has component property values without an instance`,
      );
    }
    if (instanceOverrides && !instance)
      throw new Error(`Node "${node.id}" has overrides without an instance`);

    if (componentPropertyDefs) {
      if (!componentSet)
        throw new Error(
          `Node "${node.id}" has component property definitions without a component role`,
        );
      const ids = new Set<string>();
      for (const definition of componentPropertyDefs.definitions) {
        if (ids.has(definition.id))
          throw new Error(
            `Node "${node.id}" has duplicate component property definition "${definition.id}"`,
          );
        ids.add(definition.id);
        if (definition.type === 'instanceSwap') {
          for (const targetId of [
            definition.defaultValue,
            ...(definition.preferredValues ?? []),
          ]) {
            const target = byId.get(targetId as string)!;
            if (!target.components.componentSet)
              throw new Error(
                `Instance-swap definition "${definition.id}" must target a component set`,
              );
          }
        }
      }
    }

    const refs = node.components.componentPropertyRefs;
    if (refs?.visible)
      requireDefinition(
        node,
        refs.visible,
        'boolean',
        byId,
        ownersByDefinitionId,
      );
    if (refs?.characters) {
      if (!node.components.text)
        throw new Error(
          `Node "${node.id}" has a characters property reference without text`,
        );
      requireDefinition(
        node,
        refs.characters,
        'text',
        byId,
        ownersByDefinitionId,
      );
    }
    if (refs?.mainComponent) {
      if (!instance)
        throw new Error(
          `Node "${node.id}" has a main-component property reference without an instance`,
        );
      requireDefinition(
        node,
        refs.mainComponent,
        'instanceSwap',
        byId,
        ownersByDefinitionId,
      );
    }

    if (instance && node.components.componentProperties) {
      const main = byId.get(instance.componentSetId)!;
      const definitions = instanceDefinitions(main, byId, children);
      for (const [definitionId, value] of Object.entries(
        node.components.componentProperties.values,
      )) {
        const definition = definitions.find(({ id }) => id === definitionId);
        if (!definition)
          throw new Error(
            `Instance "${node.id}" has a value for unknown component property "${definitionId}"`,
          );
        if (
          (definition.type === 'boolean' && typeof value !== 'boolean') ||
          (definition.type !== 'boolean' && typeof value !== 'string')
        )
          throw new Error(
            `Instance "${node.id}" component property "${definitionId}" has the wrong value type`,
          );
        if (
          definition.type === 'instanceSwap' &&
          !byId.get(value as string)?.components.componentSet
        )
          throw new Error(
            `Instance "${node.id}" swap property "${definitionId}" must target a component set`,
          );
      }
    }
  }
}
