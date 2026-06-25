import type { ValueSource } from '@repo/engine/nodes';
import { bindingTargetKey, type BindingTarget } from '@repo/engine/variables';

/**
 * Get the value-source entry for a specific target on a node. A binding to a
 * variable is the entry whose `source` is a pure braced reference; recover the
 * variable path via `asPureReference(entry.source)`.
 */
export function getBindingForTarget(
  sources: Record<string, ValueSource>,
  target: BindingTarget,
): ValueSource | undefined {
  return sources[bindingTargetKey(target)];
}
