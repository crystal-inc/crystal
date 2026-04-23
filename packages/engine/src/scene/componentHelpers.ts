import type { BaseNode } from '../nodes/types';
import { hasComponent } from '../nodes/guards';
import { generateId } from '@repo/shared/utils/id';
import type { SceneGraphLike } from "./SceneGraphLike";

export function isInsideComponent(graph: SceneGraphLike, nodeId: string): boolean {
  const ancestors = graph.getAncestors(nodeId);
  return ancestors.some((a) => hasComponent(a, 'component'));
}

export function deepCloneSubtree(graph: SceneGraphLike, rootId: string): BaseNode[] {
  const root = graph.getNode(rootId);
  if (!root) return [];

  const idMap = new Map<string, string>();
  const clones: BaseNode[] = [];

  const originals = [root, ...graph.getDescendants(rootId)];

  for (const orig of originals) {
    const clone = structuredClone(orig);
    const newId = generateId();
    idMap.set(orig.id, newId);
    clone.id = newId;
    clones.push(clone);
  }

  for (const clone of clones) {
    clone.parentId = clone.parentId ? (idMap.get(clone.parentId) ?? null) : null;
    // Clear childrenIds — callers use addNode(clone, clone.parentId) which rebuilds them
    if (hasComponent(clone, 'children')) {
      clone.components.children.childrenIds = [];
    }
  }

  clones[0]!.parentId = null;

  return clones;
}

/**
 * Bubble up a hit-tested node to the nearest variant (direct child of ComponentSet).
 * Single click on anything inside a component selects the variant, not the set.
 * ComponentSet is only selectable via the layers panel.
 */
export function resolveComponentHitTarget(graph: SceneGraphLike, nodeId: string): string {
  let result = nodeId;
  const ancestors = graph.getAncestors(nodeId);
  for (const ancestor of ancestors) {
    if (hasComponent(ancestor, 'componentSet')) {
      return result; // return the child just below the set (= the variant)
    }
    result = ancestor.id;
  }
  return nodeId;
}

export function resolveChildrenIds(graph: SceneGraphLike, node: BaseNode): string[] {
  if (hasComponent(node, 'instance')) {
    const variant = graph.getNode(node.components.instance.activeVariantId);
    if (!variant || !hasComponent(variant, 'children')) return [];
    return variant.components.children.childrenIds;
  }
  if (hasComponent(node, 'children')) {
    return node.components.children.childrenIds;
  }
  return [];
}
