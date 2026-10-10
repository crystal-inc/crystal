import { hashCanonicalJsonValue } from '@repo/shared';
import {
  materializePropertyOverrideOnNode,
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

/** Segment-exact logical-layer path equality. */
export function componentLayerPathsEqual(
  left: ComponentLayerPath,
  right: ComponentLayerPath,
): boolean {
  return (
    left.length === right.length && isComponentLayerPathPrefix(left, right)
  );
}

function compareOverrides(
  left: InstancePropertyOverride,
  right: InstancePropertyOverride,
): number {
  const sharedLength = Math.min(left.layerPath.length, right.layerPath.length);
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

export function getInstancePropertyOverride<Property extends PropertyTarget>(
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

/** The authored empty-path name, independent of instance source resolution. */
export function getInstanceRootNameOverride(
  overrides: readonly InstancePropertyOverride[] | undefined,
): string | undefined {
  const value = getInstancePropertyOverride(overrides ?? [], [], {
    kind: 'node-field',
    field: 'name',
  })?.value;
  return value?.kind === 'value' && typeof value.value === 'string'
    ? value.value
    : undefined;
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

export function listInstancePropertyOverridesAtPath(
  overrides: readonly InstancePropertyOverride[],
  layerPath: ComponentLayerPath,
  scope: InstanceOverridePathScope,
): readonly InstancePropertyOverride[] {
  return overrides.filter((override) =>
    scope === 'direct'
      ? componentLayerPathsEqual(layerPath, override.layerPath)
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
