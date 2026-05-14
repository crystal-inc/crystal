import type { BaseNode } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import { findEnclosingComponentSet } from '@repo/engine/scene';
import type { FigmaGUID, FigmaNodeChange } from './parseFigFile';

export function guidKey(guid: FigmaGUID | undefined): string | null {
  if (!guid) return null;
  return `${guid.sessionID}:${guid.localID}`;
}

/**
 * Pass 2 — fill `instance.mainComponentId` + `activeVariantId` by looking up
 * the Figma componentID guid in the guid map, then walking up parentId from
 * the variant to the enclosing ComponentSet.
 *
 * Instances whose componentID is missing or unknown stay dangling (empty
 * refs); the upstream consumer can either fall back to a frame or surface
 * the broken link.
 */
export function resolveInstances(
  nodes: BaseNode[],
  guidMap: Map<string, string>,
  ncMap: Map<string, FigmaNodeChange>,
): void {
  const byId = new Map(nodes.map((n) => [n.id, n]));

  for (const node of nodes) {
    if (!hasComponent(node, 'instance')) continue;
    const nc = ncMap.get(node.id);
    const targetKey = guidKey(nc?.componentID);
    if (!targetKey) continue;
    const variantId = guidMap.get(targetKey);
    if (!variantId) continue;

    const variant = byId.get(variantId);
    if (!variant) continue;
    const found = findEnclosingComponentSet(variant, (n) =>
      n.parentId ? byId.get(n.parentId) ?? null : null,
    );
    if (!found) continue;

    node.components.instance = { mainComponentId: found.set.id, activeVariantId: variantId };
  }
}
