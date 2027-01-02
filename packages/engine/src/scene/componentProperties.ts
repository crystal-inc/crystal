import type { BaseNode, ComponentPropertyDef } from '../nodes/types';
import {
  INITIAL_VARIANT_VALUE,
  variantValueText,
  type VariantAxis,
  type VariantAxisId,
} from './componentIdentity';
import { hasComponent } from '../nodes/guards';
import type { SceneGraphLike } from './SceneGraphLike';

/**
 * Project a variant's persisted coordinates onto the set's current axes. Total:
 * a coordinate the variant lacks reads as the axis default, and one of an axis
 * that is gone is not read.
 */
export function variantValuesFor(
  variant: BaseNode,
  axes: readonly VariantAxis[],
): Record<VariantAxisId, string> {
  const coords: Readonly<Record<string, unknown>> =
    variant.components.componentVariant?.coordinates ?? {};
  const out: Record<VariantAxisId, string> = {};
  for (const axis of axes)
    out[axis.id] =
      variantValueText(coords[axis.id]) ??
      variantValueText(axis.defaultValue) ??
      INITIAL_VARIANT_VALUE;
  return out;
}

/**
 * TOTAL combo → variant id resolver. Given the desired axis values (a partial
 * `{ defId: value }`, missing axes fall back to the def's `defaultValue`),
 * returns the id of the best-matching variant:
 *
 *  1. **Exact match**: a variant matching every axis wins.
 *  2. **Closest match**; else the variant with the most matched axes.
 *  3. **Deterministic tie-break**: among equal-score variants, prefer the one
 *     agreeing with the default variant on the most axes, then the earliest in
 *     child order.
 *
 * ALWAYS returns a real variant id for ANY value combination (the smart-fallback
 * behavior). Only when there are no variants at all does it fall back to
 * `defaultVariantId`.
 */
export function resolveVariantId(
  axes: readonly VariantAxis[],
  values: Record<string, string | boolean>,
  variants: readonly BaseNode[],
  defaultVariantId: string,
): string {
  if (variants.length === 0) return defaultVariantId;
  if (axes.length === 0) return defaultVariantId;

  // Desired value per axis: the instance's value if set, else the def default.
  const desired = new Map<string, string>();
  for (const axis of axes) {
    const v = values[axis.id];
    desired.set(axis.id, typeof v === 'string' ? v : axis.defaultValue);
  }

  const coordsOf = (variant: BaseNode) => variantValuesFor(variant, axes);

  const defaultVariant =
    variants.find((v) => v.id === defaultVariantId) ?? variants[0]!;
  const defaultCoords = coordsOf(defaultVariant);

  let best = variants[0]!;
  let bestScore = -1;
  let bestDefaultAgreement = -1;

  variants.forEach((variant) => {
    const coords = coordsOf(variant);
    let score = 0;
    let defaultAgreement = 0;
    for (const axis of axes) {
      if (coords[axis.id] === desired.get(axis.id)) score++;
      if (coords[axis.id] === defaultCoords[axis.id]) defaultAgreement++;
    }
    // Strictly-greater comparison keeps the earliest variant on a full tie
    // (forEach visits in child order), so the result is deterministic.
    if (
      score > bestScore ||
      (score === bestScore && defaultAgreement > bestDefaultAgreement)
    ) {
      best = variant;
      bestScore = score;
      bestDefaultAgreement = defaultAgreement;
    }
  });

  return best.id;
}

/**
 * Resolve a typed property's effective value on an instance: the instance's
 * stored value for `defId` if present, else the def's `defaultValue`.
 *
 * This is the shared "instance value ⊕ def default" rule every typed property
 * (BOOLEAN / TEXT / INSTANCE_SWAP) reads through: the same source of truth
 * render-core mirrors when it materializes an instance subtree. Returns
 * `undefined` only when the def is unknown (a dangling ref), so callers can
 * fall back to the node's own state.
 */
export function resolveComponentPropertyValue(
  instance: BaseNode,
  defId: string,
  defs: readonly ComponentPropertyDef[],
): string | boolean | undefined {
  const values = hasComponent(instance, 'componentProperties')
    ? instance.components.componentProperties.values
    : undefined;
  if (values && Object.prototype.hasOwnProperty.call(values, defId)) {
    return values[defId];
  }
  return defs.find((d) => d.id === defId)?.defaultValue;
}

/**
 * Whether a child of a component is visible when rendered inside a given
 * instance: the engine truth used to keep hit-testing / selection in step with
 * render-core's per-instance paint resolution (a child hidden by a BOOLEAN
 * property must not be hittable).
 *
 *  - No `componentPropertyRefs.visible` ref → the child's own
 *    `appearance.visible` (the property never touches unbound nodes).
 *  - A `visible` ref whose def resolves to a boolean → that boolean drives
 *    visibility (default from the def when the instance hasn't overridden it).
 *  - A dangling ref (def missing / non-boolean value) → falls back to the
 *    child's own `appearance.visible`, never silently forces a state.
 */
export function isChildVisibleInInstance(
  child: BaseNode,
  instance: BaseNode,
  defs: readonly ComponentPropertyDef[],
): boolean {
  return (
    resolveBoundVisibility(child, instance, defs) ??
    child.components.appearance.visible
  );
}

/** The visibility a boolean property decides for a child of a component, or
 * `undefined` where the child's own decides (see {@link isChildVisibleInInstance}). */
export function resolveBoundVisibility(
  child: BaseNode,
  instance: BaseNode,
  defs: readonly ComponentPropertyDef[],
): boolean | undefined {
  const ref = hasComponent(child, 'componentPropertyRefs')
    ? child.components.componentPropertyRefs.visible
    : undefined;
  if (!ref) return undefined;
  const resolved = resolveComponentPropertyValue(instance, ref, defs);
  return typeof resolved === 'boolean' ? resolved : undefined;
}

/**
 * CP-D: resolve the CHARACTERS a text child renders when placed inside a given
 * instance. The engine truth that keeps hit-testing / selection / a future
 * doc-materialization in step with render-core's per-instance TEXT paint
 * resolution: a text child whose `componentPropertyRefs.characters` binds to a
 * text def shows the instance's overridden string instead of its own content.
 *
 *  - No `characters` ref → `null` (the text node keeps its OWN content).
 *  - Otherwise the resolved value (instance value ⊕ def default) IS the override
 *    string, so a non-overriding instance shows the def default and an
 *    overriding one shows its stored value.
 *  - A dangling def / non-string value → `null`, so callers fall back to the
 *    node's own content (never-silent: mirrors render-core's `resolve_text` →
 *    keep own text).
 *
 * This is the text twin of `isChildVisibleInInstance` / `resolveInstanceSwapTarget`:
 * the same "instance value ⊕ def default" rule (`resolveComponentPropertyValue`),
 * applied to text CONTENT rather than visibility or identity.
 */
export function resolveTextOverride(
  instance: BaseNode,
  textChild: BaseNode,
  defs: readonly ComponentPropertyDef[],
): string | null {
  const ref = hasComponent(textChild, 'componentPropertyRefs')
    ? textChild.components.componentPropertyRefs.characters
    : undefined;
  if (!ref) return null;
  const resolved = resolveComponentPropertyValue(instance, ref, defs);
  return typeof resolved === 'string' ? resolved : null;
}

/**
 * CP-E: resolve the target variant a NESTED instance renders when placed inside
 * a given OUTER instance. The engine truth that keeps hit-testing / selection in
 * step with render-core's per-instance INSTANCE_SWAP paint resolution: a nested
 * instance whose `componentPropertyRefs.mainComponent` binds to an instanceSwap
 * def is repointed to the swap TARGET's default variant when the outer instance
 * overrides that def.
 *
 *  - No `mainComponent` ref → `null` (the nested instance keeps its OWN variant).
 *  - The resolved swap value (instance value ⊕ def default) is a target
 *    componentSet id; returns that set's `componentSet.defaultVariantId`.
 *  - A dangling def / non-string value / missing-or-non-set target / a set with no
 *    default variant → `null`, so callers fall back to the nested instance's own
 *    `variantId` (never-silent: mirrors render-core's `resolve_swap` → keep
 *    own variant).
 *
 * This is the swap twin of `isChildVisibleInInstance`: the same "instance value ⊕
 * def default" rule (`resolveComponentPropertyValue`), applied to identity rather
 * than visibility.
 */
export function resolveInstanceSwapTarget(
  instance: BaseNode,
  nestedChild: BaseNode,
  defs: readonly ComponentPropertyDef[],
  graph: SceneGraphLike,
): string | null {
  const ref = hasComponent(nestedChild, 'componentPropertyRefs')
    ? nestedChild.components.componentPropertyRefs.mainComponent
    : undefined;
  if (!ref) return null;
  const target = resolveComponentPropertyValue(instance, ref, defs);
  if (typeof target !== 'string') return null;
  const targetSet = graph.getNode(target);
  if (!targetSet || !hasComponent(targetSet, 'componentSet')) return null;
  return targetSet.components.componentSet.defaultVariantId || null;
}
