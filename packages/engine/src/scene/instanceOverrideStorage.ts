import { hashCanonicalJsonValue } from '@repo/shared';
import type { Paint, Fill, Stroke, RGBA } from '@repo/paint';
import type * as Y from 'yjs';
import {
  captureTextColorRange,
  resolveTextColorRange,
  subtractTextColorRange,
  colorsEqual,
} from '../nodes/text/textColorRange';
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
  const stopOrder =
    Number('stopId' in left.property) - Number('stopId' in right.property);
  if (stopOrder !== 0) return stopOrder;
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
  textRangeReference?: Y.XmlFragment,
): readonly InstancePropertyOverride[] {
  if (
    next.property.kind !== 'text-field' ||
    (next.property.field !== 'color' && next.property.field !== 'colorOpacity')
  ) {
    return normalizeInstancePropertyOverrides([
      ...reconcileGradientStopOverrides(overrides, next),
      next,
    ]);
  }
  const incoming = next.property;
  const whole = {
    from: 0,
    to:
      textRangeReference === undefined
        ? Number.MAX_SAFE_INTEGER
        : resolveTextColorRange(textRangeReference, {
            from: 0,
            to: Number.MAX_SAFE_INTEGER,
          }).to,
  };
  const edited =
    incoming.range === undefined
      ? whole
      : textRangeReference === undefined
        ? incoming.range
        : resolveTextColorRange(textRangeReference, incoming.range);
  const retained: InstancePropertyOverride[] = [];
  for (const current of overrides) {
    if (
      !componentLayerPathsEqual(current.layerPath, next.layerPath) ||
      current.property.kind !== 'text-field' ||
      current.property.field !== incoming.field
    ) {
      retained.push(current);
      continue;
    }
    const previous =
      current.property.range === undefined
        ? whole
        : textRangeReference === undefined
          ? current.property.range
          : resolveTextColorRange(textRangeReference, current.property.range);
    if (previous.to <= edited.from || previous.from >= edited.to) {
      retained.push(current);
      continue;
    }
    for (const remainder of subtractTextColorRange(previous, edited)) {
      retained.push({
        ...current,
        property: {
          ...current.property,
          range:
            textRangeReference === undefined
              ? remainder
              : captureTextColorRange(textRangeReference, remainder),
        },
      } as InstancePropertyOverride);
    }
  }
  return normalizeInstancePropertyOverrides([...retained, next]);
}

/** Parent paint edits preserve unchanged stop sources and discard superseded leaves. */
function reconcileGradientStopOverrides(
  overrides: readonly InstancePropertyOverride[],
  next: InstancePropertyOverride,
): readonly InstancePropertyOverride[] {
  const property = next.property;
  const collection =
    property.kind === 'component-field' &&
    (property.component === 'fills' || property.component === 'strokes')
      ? property.component
      : property.kind === 'collection-item-field' &&
          property.field === 'paint' &&
          !('stopId' in property) &&
          (property.component === 'fills' || property.component === 'strokes')
        ? property.component
        : undefined;
  if (!collection) return overrides;
  return overrides.flatMap((current) => {
    if (
      !componentLayerPathsEqual(current.layerPath, next.layerPath) ||
      !('stopId' in current.property) ||
      current.property.component !== collection
    )
      return [current];
    const stopProperty = current.property;
    if (
      property.kind === 'collection-item-field' &&
      stopProperty.itemId !== property.itemId
    )
      return [current];
    const value = next.value.kind === 'value' ? next.value.value : undefined;
    const paint =
      property.kind === 'component-field'
        ? (value as readonly (Fill | Stroke)[] | undefined)?.find(
            (item) => item.referenceId === stopProperty.itemId,
          )?.paint
        : (value as Paint | undefined);
    if (!paint || paint.type === 'solid' || paint.type === 'image') return [];
    const stop = paint.stops.find((stop) => stop.id === stopProperty.stopId);
    if (!stop) return [];
    return current.value.kind === 'value' &&
      colorsEqual(current.value.value as RGBA, stop.color)
      ? [current]
      : [
          {
            layerPath: current.layerPath,
            property: stopProperty,
            value: { kind: 'value' as const, value: stop.color },
          } as InstancePropertyOverride,
        ];
  });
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
  return materializeInstancePropertyOverrideList(
    node,
    listInstancePropertyOverridesAtPath(overrides, layerPath, 'direct'),
  );
}

/** Shared ordered materializer for array and persistent instance-tree paths. */
export function materializeInstancePropertyOverrideList(
  node: BaseNode,
  overrides: readonly InstancePropertyOverride[],
): BaseNode {
  let effective = node;
  const content = overrides.find(
    ({ property }) =>
      property.kind === 'text-field' && property.field === 'content',
  );
  if (content !== undefined) {
    effective = materializePropertyOverrideOnNode(
      node,
      content.property,
      content.value,
    );
  }
  const reference = effective.components.text?.doc;
  for (const override of [...overrides].sort(compareOverrides)) {
    if (override === content) continue;
    effective = materializePropertyOverrideOnNode(
      effective,
      override.property,
      override.value,
      reference,
    );
  }
  return effective;
}

export function instanceTextRangeReference(
  node: BaseNode,
  layerPath: ComponentLayerPath,
  overrides: readonly InstancePropertyOverride[],
): Y.XmlFragment | undefined {
  const content = getInstancePropertyOverride(overrides, layerPath, {
    kind: 'text-field',
    field: 'content',
  });
  return content === undefined
    ? node.components.text?.doc
    : materializePropertyOverrideOnNode(node, content.property, content.value)
        .components.text?.doc;
}

/** Deterministic digest suitable for renderer snapshot cache identity. */
export function normalizedInstanceOverridesHash(
  overrides: readonly InstancePropertyOverride[],
): string {
  const normalized = normalizeInstancePropertyOverrides(overrides);
  return hashCanonicalJsonValue(normalized);
}
