import { hashCanonicalJsonValue } from '@repo/shared';
import {
  materializePropertyOverrideOnNode,
  propertyOverrideGroupKey,
  propertyTargetKey,
} from '../nodes/propertySchema/accessors';
import type { BaseNode } from '../nodes/types';
import type { PropertyTarget } from '../nodes/propertySchema/types';
import type {
  ComponentLayerPath,
  InstancePropertyOverride,
} from './componentIdentity';

export type InstanceOverridePathScope = 'direct' | 'subtree';

/** Collision-safe canonical identity for one logical-layer property. */
export function instanceOverrideKey(
  layerPath: ComponentLayerPath,
  property: PropertyTarget,
): string {
  return JSON.stringify([[...layerPath], propertyTargetKey(property)]);
}

/** Segment-exact path containment shared by subtree reset and filtering. */
export function isComponentLayerPathPrefix(
  prefix: ComponentLayerPath,
  path: ComponentLayerPath,
): boolean {
  return (
    prefix.length <= path.length &&
    prefix.every((segment, index) => path[index] === segment)
  );
}

function compareOverrides(
  left: InstancePropertyOverride,
  right: InstancePropertyOverride,
): number {
  const sharedLength = Math.min(
    left.layerPath.length,
    right.layerPath.length,
  );
  for (let index = 0; index < sharedLength; index++) {
    const segmentOrder = left.layerPath[index]!.localeCompare(
      right.layerPath[index]!,
    );
    if (segmentOrder !== 0) return segmentOrder;
  }
  const pathOrder = left.layerPath.length - right.layerPath.length;
  if (pathOrder !== 0) return pathOrder;
  return propertyTargetKey(left.property).localeCompare(
    propertyTargetKey(right.property),
  );
}

/**
 * Collapse duplicate addresses to their latest current value and sort by the
 * canonical address. The result is state, not an append-only edit log.
 */
export function normalizeInstancePropertyOverrides(
  overrides: readonly InstancePropertyOverride[],
): readonly InstancePropertyOverride[] {
  const byAddress = new Map<string, InstancePropertyOverride>();
  for (const override of overrides) {
    byAddress.set(
      instanceOverrideKey(override.layerPath, override.property),
      override,
    );
  }
  return [...byAddress.values()].sort(compareOverrides);
}

export function getInstancePropertyOverride<
  Property extends PropertyTarget,
>(
  overrides: readonly InstancePropertyOverride[],
  layerPath: ComponentLayerPath,
  property: Property,
): InstancePropertyOverride<Property> | undefined {
  const key = instanceOverrideKey(layerPath, property);
  return overrides.find(
    (override) =>
      instanceOverrideKey(override.layerPath, override.property) === key,
  ) as InstancePropertyOverride<Property> | undefined;
}

export function setInstancePropertyOverride(
  overrides: readonly InstancePropertyOverride[],
  next: InstancePropertyOverride,
): readonly InstancePropertyOverride[] {
  return normalizeInstancePropertyOverrides([...overrides, next]);
}

export function removeInstancePropertyOverride(
  overrides: readonly InstancePropertyOverride[],
  layerPath: ComponentLayerPath,
  property: PropertyTarget,
): readonly InstancePropertyOverride[] {
  const key = instanceOverrideKey(layerPath, property);
  return overrides.filter(
    (override) =>
      instanceOverrideKey(override.layerPath, override.property) !== key,
  );
}

export function clearInstancePropertyOverrideGroup(
  overrides: readonly InstancePropertyOverride[],
  layerPath: ComponentLayerPath,
  property: PropertyTarget,
): readonly InstancePropertyOverride[] {
  const group = propertyOverrideGroupKey(property);
  return overrides.filter(
    (override) =>
      !(
        override.layerPath.length === layerPath.length &&
        isComponentLayerPathPrefix(layerPath, override.layerPath) &&
        propertyOverrideGroupKey(override.property) === group
      ),
  );
}

export function listInstancePropertyOverridesAtPath(
  overrides: readonly InstancePropertyOverride[],
  layerPath: ComponentLayerPath,
  scope: InstanceOverridePathScope,
): readonly InstancePropertyOverride[] {
  return overrides.filter((override) =>
    scope === 'direct'
      ? isComponentLayerPathPrefix(layerPath, override.layerPath) &&
        layerPath.length === override.layerPath.length
      : isComponentLayerPathPrefix(layerPath, override.layerPath),
  );
}

/** Build a detached effective node by applying only direct overrides at a path. */
export function materializeInstancePropertyOverrides(
  node: BaseNode,
  layerPath: ComponentLayerPath,
  overrides: readonly InstancePropertyOverride[],
): BaseNode {
  let effective = node;
  for (const override of listInstancePropertyOverridesAtPath(
    overrides,
    layerPath,
    'direct',
  )) {
    effective = materializePropertyOverrideOnNode(
      effective,
      override.property,
      override.value,
    );
  }
  return effective;
}

/** Deterministic digest suitable for renderer snapshot cache identity. */
export function normalizedInstanceOverridesHash(
  overrides: readonly InstancePropertyOverride[],
): string {
  const normalized = normalizeInstancePropertyOverrides(overrides);
  return hashCanonicalJsonValue(normalized);
}
