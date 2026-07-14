import type {
  NativeSceneNodeSnapshot,
  NativeSceneReadonly,
} from './nativeSceneSnapshotTypes';
import type { BaseNode, ComponentPropertyDef } from '../nodes/types';
import { deriveVariantAxes } from '../scene/componentProperties';

type PropertyDefinition = NativeSceneReadonly<ComponentPropertyDef>;
export type ComponentPropertyDefinitionOwners = ReadonlyMap<
  string,
  readonly NativeSceneNodeSnapshot[]
>;

function isComponent(node: NativeSceneNodeSnapshot): boolean {
  return node.components.component?.isComponent === true;
}

function definitionsOf(
  node: NativeSceneNodeSnapshot | undefined,
): readonly PropertyDefinition[] {
  return node?.components.componentPropertyDefs?.definitions ?? [];
}

function instanceDefinitions(
  main: NativeSceneNodeSnapshot,
  byId: ReadonlyMap<string, NativeSceneNodeSnapshot>,
  children: ReadonlyMap<string, readonly string[]>,
): readonly PropertyDefinition[] {
  const definitions = new Map(
    definitionsOf(main).map((definition) => [definition.id, definition]),
  );
  if (main.components.componentSet) {
    const derived = deriveVariantAxes(
      main.id,
      (parentId) =>
        (children.get(parentId) ?? []).map(
          (id) => byId.get(id)!,
        ) as unknown as BaseNode[],
      main.components.componentSet.defaultVariantId,
    );
    for (const definition of derived)
      if (!definitions.has(definition.id))
        definitions.set(definition.id, definition);
  }
  return [...definitions.values()];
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
      (isComponent(current) || current.components.componentSet)
    )
      return current;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  const detachedOwners =
    ownersByDefinitionId?.get(definitionId) ??
    [...byId.values()].filter(
      (candidate) =>
        (isComponent(candidate) || candidate.components.componentSet) &&
        definitionsOf(candidate).some(({ id }) => id === definitionId),
    );
  return detachedOwners.length === 1 ? detachedOwners[0] : undefined;
}

export function indexComponentPropertyDefinitionOwners(
  nodes: Iterable<NativeSceneNodeSnapshot>,
): ComponentPropertyDefinitionOwners {
  const owners = new Map<string, NativeSceneNodeSnapshot[]>();
  for (const node of nodes) {
    if (!isComponent(node) && !node.components.componentSet) continue;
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
  selectedRootIds: ReadonlySet<string>,
  ownersByDefinitionId: ComponentPropertyDefinitionOwners,
): void {
  for (const node of byId.values()) {
    const { componentSet, instance, componentPropertyDefs } = node.components;
    if (componentSet) {
      if (!isComponent(node))
        throw new Error(`Component set "${node.id}" must be a component`);
      const defaultVariant = byId.get(componentSet.defaultVariantId)!;
      if (
        (!selectedRootIds.has(defaultVariant.id) &&
          defaultVariant.parentId !== node.id) ||
        !isComponent(defaultVariant)
      )
        throw new Error(
          `Component set "${node.id}" default variant must be a direct component child`,
        );
    }

    if (instance) {
      const main = byId.get(instance.mainComponentId)!;
      const active = byId.get(instance.activeVariantId)!;
      if (main.components.componentSet) {
        if (active.parentId !== main.id || !isComponent(active))
          throw new Error(
            `Instance "${node.id}" active variant is not a member of component set "${main.id}"`,
          );
      } else {
        const parent = main.parentId ? byId.get(main.parentId) : undefined;
        if (
          !isComponent(main) ||
          parent?.components.componentSet ||
          active.id !== main.id
        )
          throw new Error(
            `Instance "${node.id}" main component has an invalid role`,
          );
      }
    } else if (node.components.componentProperties) {
      throw new Error(
        `Node "${node.id}" has component property values without an instance`,
      );
    }

    if (componentPropertyDefs) {
      if (!isComponent(node) && !componentSet)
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
      const main = byId.get(instance.mainComponentId)!;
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
