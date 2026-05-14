import type { BaseNode } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';

/**
 * For every ComponentSet whose `defaultVariantId` is still empty, picks the
 * first child carrying the `component` flag (in array order). Sets that
 * already have a default — e.g. those built explicitly during creation —
 * are skipped.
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
