import type { BaseNode } from '@repo/engine/nodes';
import {
  compatibleTargetsForVariable,
  type BindingTarget,
  type VariableType,
} from '@repo/engine/variables';
import type { CompositeBindingLeg } from './types';

/**
 * Composition composite — dynamic shape `{ [key: string]: TypedValue<...> }`.
 * Plan depends on the resolved composition VALUE (which keys it carries),
 * not just the node shape — that's why this helper takes the value where
 * the other composite plans don't.
 *
 * Per Tokens Studio: applying a composition writes its property values
 * into the matching slots on the SINGLE selected layer. Unknown keys are
 * skipped — best-effort mirrors TS's behaviour ("applies styling
 * properties to the layer it's applied to").
 *
 * Each known key delegates target resolution to the engine's
 * `compatibleTargetsForVariable`, then picks a specific entry by `kind` /
 * `field`. Adding a new key is one row in `KEY_SPECS` — no new collection
 * walking, no duplicated `referenceId` plumbing.
 */

interface KeySpec {
  /** Variable type used to query `compatibleTargetsForVariable`. */
  type: VariableType;
  /** Pick the matching target out of the compatible set (first match wins). */
  pick: (target: BindingTarget) => boolean;
}

const KEY_SPECS: Record<string, KeySpec> = {
  fill: { type: 'color', pick: (t) => t.kind === 'fill' },
  borderColor: { type: 'color', pick: (t) => t.kind === 'stroke' },
  borderWidth: { type: 'borderWidth', pick: (t) => t.kind === 'stroke' && t.field === 'width' },
  opacity: { type: 'opacity', pick: () => true },
  borderRadius: { type: 'borderRadius', pick: () => true },
  width: { type: 'sizing', pick: (t) => t.kind === 'transform' && t.field === 'width' },
  height: { type: 'sizing', pick: (t) => t.kind === 'transform' && t.field === 'height' },
  x: { type: 'spacing', pick: (t) => t.kind === 'transform' && t.field === 'x' },
  y: { type: 'spacing', pick: (t) => t.kind === 'transform' && t.field === 'y' },
};

export function planCompositionBindings(
  node: BaseNode,
  compositionValue: Record<string, unknown> | null | undefined,
): CompositeBindingLeg[] {
  if (!compositionValue) return [];

  const plan: CompositeBindingLeg[] = [];
  for (const key of Object.keys(compositionValue)) {
    const spec = KEY_SPECS[key];
    if (!spec) continue;
    const target = compatibleTargetsForVariable(node, spec.type).find(spec.pick);
    if (target) plan.push({ target, subField: key });
  }
  return plan;
}
