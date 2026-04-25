import type { BaseNode } from '@repo/engine/nodes';
import type { VariableType } from '@repo/engine/variables';
import { planTypographyBindings } from './typography';
import { planBorderBindings } from './border';
import { planBoxShadowBindings } from './boxShadow';
import { planCompositionBindings } from './composition';
import type { CompositeBindingLeg } from './types';

/**
 * Compute the binding fanout plan for a composite variable on a given node.
 * Accepts the broader `VariableType` so callers don't need to pre-narrow —
 * non-composite types (and unsupported composites) return an empty plan.
 *
 * Returns an empty array when:
 *  - the type isn't a fanout composite (any atomic type, plus `gradient` /
 *    `transition` — see notes below),
 *  - the node can't carry this composite (e.g. typography on a non-text
 *    node, border on a node with no stroke),
 *  - composition was requested but no `resolvedValue` was provided (its
 *    plan depends on which keys the value carries, not just the node).
 *
 * Excluded composites:
 *  - `gradient` resolves to a Paint and binds via the atomic fill/stroke
 *    paint path (handled by `compatibleTargetsForVariable`).
 *  - `transition` has no node-level mapping (animation timeline data).
 *
 * Each plan entry is `{ target, subField }`: the BindingTarget where the
 * resolved sub-value lands, and the field name that picks it out of the
 * composite at resolve time (matching `subField` on the stored binding).
 */
export function planCompositeBindings(
  node: BaseNode,
  variableType: VariableType,
  resolvedValue?: Record<string, unknown> | null,
): CompositeBindingLeg[] {
  switch (variableType) {
    case 'typography':  return planTypographyBindings(node);
    case 'border':      return planBorderBindings(node);
    case 'boxShadow':   return planBoxShadowBindings(node);
    case 'composition': return planCompositionBindings(node, resolvedValue);
    default:            return [];
  }
}
