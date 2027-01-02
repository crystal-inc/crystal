import type { BaseNode } from '../nodes/types';
import {
  axisInText,
  type VariantAxis,
  type VariantAxisId,
} from './componentIdentity';
import { resolveVariantId, variantValuesFor } from './componentProperties';
import { jsonEqual } from '../utils/equality';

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
    return defaultValue === axis.defaultValue && jsonEqual(values, axis.values)
      ? axis
      : { ...axis, values, defaultValue };
  });
}

/** A set's variant properties, as its variants have them. */
export interface VariantProperties {
  readonly axes: readonly VariantAxis[];
  /** Total: every axis has a value. `undefined` for a node that is no variant. */
  readonly valuesOf: (variantId: string) => VariantValues | undefined;
  /**
   * The variant an instance shows once one of its properties is given a value:
   * of the variants that have it, the one closest to the variant shown now.
   * Only when no variant has it does the closest of all answer.
   */
  readonly variantFor: (
    shownVariantId: string,
    chosen: { readonly axisId: VariantAxisId; readonly value: string },
  ) => string;
}

/**
 * Read a set's variant properties. The axes are stored on the set and each
 * value on its variant, so a merge of two people's edits, or the undo of one,
 * can leave them naming different things. The variants decide: whoever shows,
 * picks or writes the properties reads them here, not from the set alone.
 */
export function readVariantProperties(
  stored: readonly VariantAxis[],
  variants: readonly BaseNode[],
  defaultVariantId: string,
): VariantProperties {
  const axes = stored.map(axisInText);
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
    variantFor: (shownVariantId, { axisId, value }) => {
      const having = variants.filter(
        ({ id }) => values.get(id)![axisId] === value,
      );
      // Against the stored axes, as the values were read: a value a variant
      // lacks is the default the set stores.
      return resolveVariantId(
        axes,
        { ...values.get(shownVariantId), [axisId]: value },
        having.length > 0 ? having : variants,
        defaultVariantId,
      );
    },
  };
}
