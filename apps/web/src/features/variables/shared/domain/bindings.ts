import type { VariableBinding } from '@repo/engine/nodes';
import { bindingTargetKey, type BindingTarget } from '@repo/engine/variables';

/**
 * Get the binding for a specific target on a node.
 */
export function getBindingForTarget(
  bindings: Record<string, VariableBinding>,
  target: BindingTarget,
): VariableBinding | undefined {
  return bindings[bindingTargetKey(target)];
}
