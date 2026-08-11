import {
  getPropertyDefinition,
  propertyTargetKey,
} from '../nodes/propertySchema/accessors';
import type { EditCapability } from '../nodes/propertySchema/types';
import type { PropertyTarget } from '../nodes/propertySchema/types';
import type {
  ComponentLayerPath,
  InstancePropertyOverride,
} from './componentIdentity';
import {
  isComponentLayerPathPrefix,
  listInstancePropertyOverridesAtPath,
} from './instanceOverrideStorage';
import type { CollectionKey } from './SceneGraphLike';

const INSTANCE_PLACEMENT_CAPABILITIES = new Set<EditCapability>([
  'move',
  'rotate',
  'flip',
  'constraints',
  'layout-child',
  'lock',
  'export',
  'variable-mode',
  'vector-geometry',
]);

/** Product-independent identity of one row in “Reset specific change”. */
export type InstanceOverrideGroup =
  | { readonly kind: 'size' }
  | {
      readonly kind: 'collection';
      readonly collection: CollectionKey;
    }
  | {
      readonly kind: 'component-property';
      readonly definitionId: string;
    }
  | {
      readonly kind: 'property';
      readonly property: PropertyTarget;
    };

export type InstanceOverrideReset =
  | {
      readonly kind: 'subtree';
      readonly layerPath: ComponentLayerPath;
    }
  | {
      readonly kind: 'group';
      readonly layerPath: ComponentLayerPath;
      readonly group: InstanceOverrideGroup;
    };

/**
 * Whether a property on the real instance root belongs to the component
 * override layer. Placement/parent-layout metadata and source selection stay
 * on the concrete node; inherited visual/content behavior uses the empty path.
 */
export function isInstanceRootOverrideProperty(
  property: PropertyTarget,
): boolean {
  if (
    property.kind === 'component-field' &&
    property.component === 'instance'
  ) {
    return false;
  }
  const definition = getPropertyDefinition(property);
  return !definition.capabilities.every((capability) =>
    INSTANCE_PLACEMENT_CAPABILITIES.has(capability),
  );
}

/** Derive reset semantics from the canonical property address itself. */
export function propertyOverrideGroup(
  property: PropertyTarget,
): InstanceOverrideGroup {
  if (
    property.kind === 'component-field' &&
    property.component === 'transform' &&
    property.path.length === 1 &&
    (property.path[0] === 'width' || property.path[0] === 'height')
  ) {
    return { kind: 'size' };
  }
  if (
    property.kind === 'component-field' &&
    (property.component === 'fills' ||
      property.component === 'strokes' ||
      property.component === 'effects') &&
    property.path.length === 1
  ) {
    return { kind: 'collection', collection: property.component };
  }
  if (
    property.kind === 'component-field' &&
    property.component === 'componentProperties' &&
    property.path[0] === 'values' &&
    property.path.length === 2
  ) {
    return {
      kind: 'component-property',
      definitionId: property.path[1],
    };
  }
  return { kind: 'property', property };
}

/** Collision-safe value key; labels never participate in group equality. */
export function instanceOverrideGroupKey(group: InstanceOverrideGroup): string {
  switch (group.kind) {
    case 'size':
      return JSON.stringify([group.kind]);
    case 'collection':
      return JSON.stringify([group.kind, group.collection]);
    case 'component-property':
      return JSON.stringify([group.kind, group.definitionId]);
    case 'property':
      return JSON.stringify([group.kind, propertyTargetKey(group.property)]);
  }
}

/** Unique direct reset groups at one logical instance layer, in stored order. */
export function listInstanceOverrideGroups(
  overrides: readonly InstancePropertyOverride[],
  layerPath: ComponentLayerPath,
): readonly InstanceOverrideGroup[] {
  const groups = new Map<string, InstanceOverrideGroup>();
  for (const override of listInstancePropertyOverridesAtPath(
    overrides,
    layerPath,
    'direct',
  )) {
    const group = propertyOverrideGroup(override.property);
    const key = instanceOverrideGroupKey(group);
    if (!groups.has(key)) groups.set(key, group);
  }
  return [...groups.values()];
}

function isInstancePropertyOverrideInGroup(
  override: InstancePropertyOverride,
  groupKey: string,
): boolean {
  return (
    instanceOverrideGroupKey(propertyOverrideGroup(override.property)) ===
    groupKey
  );
}

/** Remove one semantic group regardless of the logical layer that owns it. */
export function removeInstancePropertyOverrideGroup(
  overrides: readonly InstancePropertyOverride[],
  group: InstanceOverrideGroup,
): readonly InstancePropertyOverride[] {
  const groupKey = instanceOverrideGroupKey(group);
  return overrides.filter(
    (override) => !isInstancePropertyOverrideInGroup(override, groupKey),
  );
}

/** Pure reset projection shared by preflight and transactional application. */
export function resetInstancePropertyOverrides(
  overrides: readonly InstancePropertyOverride[],
  reset: InstanceOverrideReset,
): readonly InstancePropertyOverride[] {
  if (reset.kind === 'subtree') {
    return overrides.filter(
      (override) =>
        !isComponentLayerPathPrefix(reset.layerPath, override.layerPath),
    );
  }

  const groupKey = instanceOverrideGroupKey(reset.group);
  return overrides.filter(
    (override) =>
      !(
        override.layerPath.length === reset.layerPath.length &&
        isComponentLayerPathPrefix(reset.layerPath, override.layerPath) &&
        isInstancePropertyOverrideInGroup(override, groupKey)
      ),
  );
}
