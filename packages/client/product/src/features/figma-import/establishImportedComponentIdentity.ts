import type { BaseNode } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import { getVariantsOf } from '@repo/engine/scene';
import {
  establishVariantIdentityFromNames,
  generateComponentLayerId,
} from '@repo/engine/scene';

/** The layers of each parent, in the order of `nodes`. */
export function childrenByParent(
  nodes: readonly BaseNode[],
): ReadonlyMap<string, BaseNode[]> {
  const children = new Map<string, BaseNode[]>();
  for (const node of nodes) {
    if (node.parentId === null) continue;
    const siblings = children.get(node.parentId);
    if (siblings) siblings.push(node);
    else children.set(node.parentId, [node]);
  }
  return children;
}

/**
 * Finalize explicit variant axes, coordinates, and logical layer identity at
 * the import boundary. Runtime code never needs to parse names or infer layer
 * correspondence again.
 */
export function establishImportedComponentIdentity(nodes: BaseNode[]): void {
  const children = childrenByParent(nodes);
  const childrenOf = (parentId: string) => children.get(parentId) ?? [];
  for (const set of nodes) {
    if (!hasComponent(set, 'componentSet')) continue;
    const variants = getVariantsOf(set.id, childrenOf);
    if (variants.length === 0) continue;
    const defaultVariantId =
      set.components.componentSet.defaultVariantId || variants[0]!.id;
    const identity = establishVariantIdentityFromNames(
      variants.map(({ id, name }) => ({ id, name })),
      defaultVariantId,
    );
    set.components.componentSet = {
      defaultVariantId,
      variantAxes: [...identity.axes],
    };
    for (const variant of variants) {
      variant.components.componentVariant = {
        coordinates: { ...identity.coordinatesByVariantId[variant.id] },
      };
    }

    const sourceIds = new Map<
      string,
      ReturnType<typeof generateComponentLayerId>
    >();
    const walk = (parentId: string, path: string, reuse: boolean): void => {
      const siblingCounts = new Map<string, number>();
      for (const child of childrenOf(parentId)) {
        const signature = `${child.type}\u0000${child.name}`;
        const occurrence = siblingCounts.get(signature) ?? 0;
        siblingCounts.set(signature, occurrence + 1);
        const key = `${path}/${signature}\u0000${occurrence}`;
        const id = reuse ? sourceIds.get(key) : undefined;
        const layerId = id ?? generateComponentLayerId();
        if (!id) sourceIds.set(key, layerId);
        child.components.componentLayer = { id: layerId };
        walk(child.id, key, reuse);
      }
    };
    variants.forEach((variant, index) => walk(variant.id, '', index > 0));
  }
}
