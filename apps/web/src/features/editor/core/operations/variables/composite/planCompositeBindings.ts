import type { BaseNode } from '@repo/engine/nodes';
import type { VariableType } from '@repo/engine/variables';
import { planTypographyBindings } from './typography';
import { planBorderBindings } from './border';
import { planBoxShadowBindings } from './boxShadow';
import type { CompositeBindingLeg } from './types';

/**
 * Compute the binding fanout plan for a composite variable on a given node.
 * Accepts the broader `VariableType` so callers don't need to pre-narrow —
 * non-composite types return an empty plan.
 *
 * Returns an empty array when:
 *  - the type isn't a composite,
 *  - the node can't carry this composite (e.g. typography on a non-text
 *    node, border on a node with no stroke).
 *
 * Each plan entry is `{ target, subField }`: the BindingTarget where the
 * resolved sub-value lands, and the field name that picks it out of the
 * composite at resolve time (matching `subField` on the stored binding).
 */
export function planCompositeBindings(
  node: BaseNode,
  variableType: VariableType,
): CompositeBindingLeg[] {
  switch (variableType) {
    case 'typography':  return planTypographyBindings(node);
    case 'border':      return planBorderBindings(node);
    case 'boxShadow':   return planBoxShadowBindings(node);
    default:            return [];
  }
}
