import { canonicalJsonStringify, hashCanonicalJsonValue } from '@repo/shared';
import {
  equalRGBA,
  type Paint,
  type Fill,
  type Stroke,
  type RGBA,
} from '@repo/paint';
import type * as Y from 'yjs';
import { textOverrideMarkStart } from '../nodes/text/plainText';
import {
  captureTextRange,
  resolveAnchoredTextRange,
  type TextRange,
  resolveTextRange,
  subtractTextRange,
} from '../nodes/text/textRange';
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
  const textFillOrder =
    Number(
      right.property.kind === 'text-field' && right.property.field === 'fills',
    ) -
    Number(
      left.property.kind === 'text-field' && left.property.field === 'fills',
    );
  if (textFillOrder !== 0) return textFillOrder;
  // Materialize collection bodies before their item fields. Canonical address
  // ordering alone places collection-item-field before component-field.
  const collectionOrder =
    Number(left.property.kind === 'collection-item-field') -
    Number(right.property.kind === 'collection-item-field');
  if (collectionOrder !== 0) return collectionOrder;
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
  const incoming = next.property;
  const aggregate =
    incoming.kind === 'text-field' && incoming.field === 'fills';
  const leaf =
    incoming.kind === 'collection-item-field' &&
    incoming.component === 'fills' &&
    incoming.range !== undefined;
  if (!aggregate && !leaf)
    return normalizeInstancePropertyOverrides([
      ...reconcileGradientStopOverrides(overrides, next),
      next,
    ]);
  const whole = {
    from: 0,
    to:
      textRangeReference === undefined
        ? Number.MAX_SAFE_INTEGER
        : resolveTextRange(textRangeReference, {
            from: 0,
            to: Number.MAX_SAFE_INTEGER,
          }).to,
  };
  const edited =
    incoming.range === undefined
      ? whole
      : textRangeReference === undefined
        ? incoming.range
        : resolveTextRange(textRangeReference, incoming.range);
  const retained: InstancePropertyOverride[] = [];
  for (const current of overrides) {
    const property = current.property;
    const oldAggregate =
      property.kind === 'text-field' && property.field === 'fills';
    const oldLeaf =
      property.kind === 'collection-item-field' &&
      property.component === 'fills';
    const sameLeaf =
      leaf &&
      oldLeaf &&
      property.itemId === incoming.itemId &&
      property.field === incoming.field &&
      ('stopId' in property ? property.stopId : undefined) ===
        ('stopId' in incoming ? incoming.stopId : undefined);
    if (
      !componentLayerPathsEqual(current.layerPath, next.layerPath) ||
      !((aggregate && (oldAggregate || oldLeaf)) || sameLeaf)
    ) {
      retained.push(current);
      continue;
    }
    if (
      aggregate &&
      oldLeaf &&
      current.value.kind === 'value' &&
      next.value.kind === 'value'
    ) {
      const fill = (next.value.value as Fill[]).find(
        (fill) => fill.referenceId === property.itemId,
      );
      const retainedValue =
        fill === undefined
          ? undefined
          : 'stopId' in property
            ? fill.paint.type === 'solid' ||
              fill.paint.type === 'image' ||
              fill.paint.type === 'program'
              ? undefined
              : fill.paint.stops.find((stop) => stop.id === property.stopId)
                  ?.color
            : Reflect.get(fill, property.field);
      if (
        retainedValue !== undefined &&
        canonicalJsonStringify(retainedValue) ===
          canonicalJsonStringify(current.value.value)
      ) {
        retained.push(current);
        continue;
      }
    }
    const previous =
      property.range === undefined
        ? whole
        : textRangeReference === undefined
          ? property.range
          : resolveTextRange(textRangeReference, property.range);
    if (previous.to <= edited.from || previous.from >= edited.to) {
      retained.push(current);
      continue;
    }
    // Default fills remain the inheritance source outside a scoped override.
    if (
      oldLeaf &&
      property.range === undefined &&
      incoming.range !== undefined
    ) {
      retained.push(current);
      continue;
    }
    for (const remainder of subtractTextRange(previous, edited))
      retained.push({
        ...current,
        property: {
          ...property,
          range:
            textRangeReference === undefined
              ? remainder
              : captureTextRange(textRangeReference, remainder),
        },
      } as InstancePropertyOverride);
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
    if (
      !paint ||
      paint.type === 'solid' ||
      paint.type === 'image' ||
      paint.type === 'program'
    )
      return [];
    const stop = paint.stops.find((stop) => stop.id === stopProperty.stopId);
    if (!stop) return [];
    return current.value.kind === 'value' &&
      equalRGBA(current.value.value as RGBA, stop.color)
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

/** The collection an override sets as a whole, where others address its items. */
function replacedCollection(property: PropertyTarget): string | null {
  return property.kind === 'component-field' &&
    property.path.length === 1 &&
    property.path[0] === property.component
    ? property.component
    : null;
}

/**
 * Keep a live anchor's positions, otherwise keep the original address.
 * Clamping to the current label is for drawing only.
 */
export function storedInstanceTextRange(
  range: TextRange,
  reference?: Y.XmlFragment,
) {
  return (
    (reference && resolveAnchoredTextRange(reference, range)) ?? {
      from: range.from,
      to: range.to,
    }
  );
}

/** The characters an override is limited to, if any. */
function overrideRange(property: PropertyTarget) {
  return 'range' in property ? property.range : undefined;
}

/**
 * One list that shows what `inner` followed by `outer` shows: the overrides an
 * instance keeps, joined by those the instance around it sets on the same
 * layers. The outer one wins per address, and where it replaces a collection or
 * the text as a whole, what `inner` set on a part of the old one goes with it.
 */
export function joinInstancePropertyOverrides(
  inner: readonly InstancePropertyOverride[],
  outer: readonly InstancePropertyOverride[],
  referenceFor: (path: ComponentLayerPath) => Y.XmlFragment | undefined,
): readonly InstancePropertyOverride[] {
  const collections = new Set<string>();
  const texts = new Map<
    string,
    {
      length: number;
      source?: {
        reference: Y.XmlFragment | undefined;
        start: number | undefined;
      };
    }
  >();
  const partKey = (path: ComponentLayerPath, part: string) =>
    JSON.stringify([path, part]);
  for (const { layerPath, property, value } of outer) {
    const collection = replacedCollection(property);
    if (collection !== null) collections.add(partKey(layerPath, collection));
    else if (
      property.kind === 'text-field' &&
      property.field === 'content' &&
      value.kind === 'value'
    )
      texts.set(partKey(layerPath, 'content'), {
        length: (value.value as string).length,
      });
  }
  let joined: readonly InstancePropertyOverride[] =
    collections.size === 0 && texts.size === 0
      ? inner
      : inner.flatMap((override): InstancePropertyOverride[] => {
          const { layerPath, property } = override;
          const range = overrideRange(property);
          if (range !== undefined) {
            const text = texts.get(partKey(layerPath, 'content'));
            if (text === undefined) return [override];
            // Only the first run's marks survive a content replacement.
            if (!text.length) return [];
            if (!text.source) {
              const reference = referenceFor(layerPath);
              text.source = {
                reference,
                start: reference && textOverrideMarkStart(reference),
              };
            }
            const { reference, start } = text.source;
            if (!reference) return [override];
            const { from, to } = storedInstanceTextRange(range, reference);
            return start !== undefined && from <= start && to > start
              ? [
                  {
                    ...override,
                    property: {
                      ...property,
                      range: { from: start, to: start + text.length },
                    },
                  } as InstancePropertyOverride,
                ]
              : [];
          }
          return property.kind === 'collection-item-field' &&
            !('stopId' in property) &&
            collections.has(partKey(layerPath, property.component))
            ? []
            : [override];
        });
  for (const override of outer)
    joined = setInstancePropertyOverride(joined, override);
  return joined;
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

export function isConcreteInstanceSourceProperty(
  override: InstancePropertyOverride,
): boolean {
  return (
    override.property.kind === 'component-field' &&
    override.property.component === 'instance'
  );
}

/** An instance owns its appearance. Its variant has an independent one. */
export function appliesToInstanceBody({
  property,
}: InstancePropertyOverride): boolean {
  return (
    property.kind !== 'component-field' || property.component !== 'appearance'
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

// A read-only styled fragment has fresh Yjs IDs but the same positions as
// its content source. Keep that source for as long as the view is alive.
// Content replacements and list structure changes start a new address space.
const styleSources = new WeakMap<Y.XmlFragment, Y.XmlFragment>();

function textRangeSource(node: BaseNode): Y.XmlFragment | undefined {
  const doc = node.components.text?.doc;
  return doc && (styleSources.get(doc) ?? doc);
}

/** Shared ordered materializer for array and persistent instance-tree paths. */
export function materializeInstancePropertyOverrideList(
  node: BaseNode,
  overrides: readonly InstancePropertyOverride[],
  select?: (override: InstancePropertyOverride) => boolean,
): BaseNode {
  if (overrides.length === 0) return node;
  if (select) overrides = overrides.filter(select);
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
  const reference = textRangeSource(effective);
  for (const override of [...overrides].sort(compareOverrides)) {
    if (override === content) continue;
    effective = materializePropertyOverrideOnNode(
      effective,
      override.property,
      override.value,
      reference,
    );
  }
  const doc = effective.components.text?.doc;
  if (
    doc &&
    reference &&
    doc !== reference &&
    !overrides.some(
      ({ property }) =>
        property.kind === 'text-field' && property.field === 'listStyle',
    )
  )
    styleSources.set(doc, reference);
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
    ? textRangeSource(node)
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
