import type { BaseNode } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';

/**
 * Pass 3 — for every ComponentSet whose `defaultVariantId` is still empty,
 * pick the first child carrying the `component` flag (in document order).
 * Synthetic Sets are already populated during Pass 1's wrap step and skip
 * this pass.
 *
 * Document order = order nodes were pushed into the array by `processNode`,
 * which matches the recursion order (depth-first).
 */
export function resolveDefaultVariants(nodes: BaseNode[]): void {
  for (const set of nodes) {
    if (!hasComponent(set, 'componentSet')) continue;
    if (set.components.componentSet.defaultVariantId !== '') continue;

    const firstVariant = nodes.find(
      (n) => n.parentId === set.id && hasComponent(n, 'component'),
    );
    if (firstVariant) {
      set.components.componentSet = { defaultVariantId: firstVariant.id };
    }
  }
}
