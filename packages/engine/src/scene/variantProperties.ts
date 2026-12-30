import type { BaseNode } from '../nodes/types';
import type { VariantAxis, VariantAxisId } from './componentIdentity';
import { resolveVariantId, variantValuesFor } from './componentProperties';

/** One variant's value on every axis of its set. */
export type VariantValues = Readonly<Record<VariantAxisId, string>>;

/**
 * The axes with exactly the values the variants have. One no variant has would
 * stay in an instance's menu and lead nowhere; one the axis does not list could
 * not be picked. The default is what the default variant is. An axis that
 * already says all that is returned as it is.
 */
export function axesOfVariantValues(
  axes: readonly VariantAxis[],
  variants: readonly VariantValues[],
  defaultVariant: VariantValues | undefined = variants[0],
): readonly VariantAxis[] {
  if (defaultVariant === undefined) return axes;
  return axes.map((axis) => {
    const held = new Set(variants.map((values) => values[axis.id]!));
    const listed = axis.values.filter((value) => held.has(value));
    const values = [...new Set([...listed, ...held])];
    const defaultValue = defaultVariant[axis.id]!;
    return defaultValue === axis.defaultValue &&
      values.length === axis.values.length &&
      listed.length === axis.values.length
      ? axis
      : { ...axis, values, defaultValue };
  });
}

/** A set's variant properties, as its variants have them. */
export interface VariantProperties {
  readonly axes: readonly VariantAxis[];
  /** Total: every axis has a value. `undefined` for a node that is no variant. */
  readonly valuesOf: (variantId: string) => VariantValues | undefined;
}

/**
 * Read a set's variant properties. The axes are stored on the set and each
 * value on its variant, so a merge of two people's edits, or the undo of one,
 * can leave them naming different things. The variants decide: whoever shows,
 * writes or encodes the properties reads them here, not from the set alone.
 */
export function readVariantProperties(
  axes: readonly VariantAxis[],
  variants: readonly BaseNode[],
  defaultVariantId: string,
): VariantProperties {
  const values = new Map<string, VariantValues>(
    variants.map((variant) => [variant.id, variantValuesFor(variant, axes)]),
  );
  return {
    axes: axesOfVariantValues(
      axes,
      [...values.values()],
      values.get(defaultVariantId),
    ),
    valuesOf: (variantId) => values.get(variantId),
  };
}

/**
 * The variant an instance shows once one of its properties is given a value: of
 * the variants that have it, the one closest to what the instance shows now.
 * Only when no variant has it does the closest of all answer.
 */
export function resolveVariantForValue(
  axes: readonly VariantAxis[],
  current: VariantValues,
  chosen: { readonly axisId: VariantAxisId; readonly value: string },
  variants: readonly BaseNode[],
  defaultVariantId: string,
): string {
  const having = variants.filter(
    (variant) =>
      variantValuesFor(variant, axes)[chosen.axisId] === chosen.value,
  );
  return resolveVariantId(
    axes,
    { ...current, [chosen.axisId]: chosen.value },
    having.length > 0 ? having : variants,
    defaultVariantId,
  );
}
