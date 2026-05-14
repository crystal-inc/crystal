import type { BaseNode } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';

/**
 * Walks up `parentId` from `startNode` until it finds the enclosing
 * ComponentSet (a node carrying the `componentSet` flag). Returns null if
 * none is found.
 *
 * Pure utility — operates on a plain id→node map, no SceneGraph dependency.
 * The runtime equivalent `resolveComponentHitTarget` in `@repo/engine/scene`
 * answers a related but different question (it returns the variant under
 * the Set, not the Set itself).
 */
export function findEnclosingComponentSet(
  startNode: BaseNode,
  byId: Map<string, BaseNode>,
): BaseNode | null {
  let current: BaseNode | undefined = startNode;
  while (current) {
    if (hasComponent(current, 'componentSet')) return current;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return null;
}
