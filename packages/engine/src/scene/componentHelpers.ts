import type { BaseNode, NodeComponents } from '../nodes/types';
import { hasComponent } from '../nodes/guards';
import { cloneNode } from '../nodes/clone';
import { generateId } from '@repo/shared';
import type { SceneGraphLike } from "./SceneGraphLike";

/**
 * Applies the canonical engine flags that turn a (set, variant) frame pair
 * into a ComponentSet wrapping a variant. The flag set itself is identical
 * across contexts — what differs is how the mutation is routed (in-place
 * BaseNode mutation vs scene-store updateComponent). Callers supply a
 * `setComponent` callback that knows how to apply a single mutation in
 * their context.
 */
export function applyComponentSetWrap(
  setId: string,
  variantId: string,
  setComponent: <K extends keyof NodeComponents>(
    nodeId: string,
    key: K,
    value: NonNullable<NodeComponents[K]>,
  ) => void,
): void {
  setComponent(setId, 'children', { clipContent: false });
  setComponent(setId, 'componentSet', { defaultVariantId: variantId });
  setComponent(setId, 'component', { isComponent: true });
  setComponent(variantId, 'component', { isComponent: true });
}

export function isInsideComponent(graph: SceneGraphLike, nodeId: string): boolean {
  return isInsideComponentByLookup(nodeId, (id) => graph.getNode(id));
}

type NodeLookup = (id: string) => BaseNode | undefined;
type ParentIdLookup = (id: string) => string | null | undefined;

export function isInsideComponentByLookup(
  nodeId: string,
  getNode: NodeLookup,
  getParentId: ParentIdLookup = (id) => getNode(id)?.parentId,
): boolean {
  const visited = new Set<string>();
  let parentId = getParentId(nodeId);
  while (parentId !== null && parentId !== undefined) {
    if (visited.has(parentId)) return false;
    visited.add(parentId);
    const parent = getNode(parentId);
    if (!parent) return false;
    if (hasComponent(parent, 'component')) return true;
    parentId = getParentId(parentId);
  }
  return false;
}

export function isValidInstanceParent(
  node: BaseNode,
  getNode: NodeLookup,
  getParentId?: ParentIdLookup,
): boolean {
  return (
    !hasComponent(node, 'componentSet')
    && !hasComponent(node, 'component')
    && !isInsideComponentByLookup(node.id, getNode, getParentId)
  );
}

/**
 * True when `node` is a variant — has the `component` flag AND its parent is a
 * ComponentSet. Stricter than just checking the `component` flag because a
 * raw `component` flag can exist on a frame that isn't (yet) inside a set.
 */
export function isComponentSetVariant(graph: SceneGraphLike, node: BaseNode): boolean {
  if (!hasComponent(node, 'component')) return false;
  if (!node.parentId) return false;
  const parent = graph.getNode(node.parentId);
  return parent ? hasComponent(parent, 'componentSet') : false;
}

export function deepCloneSubtree(graph: SceneGraphLike, rootId: string): BaseNode[] {
  const root = graph.getNode(rootId);
  if (!root) return [];

  const idMap = new Map<string, string>();
  const clones: BaseNode[] = [];

  const originals = [root, ...graph.getDescendants(rootId)];

  for (const orig of originals) {
    const clone = cloneNode(orig);
    const newId = generateId();
    idMap.set(orig.id, newId);
    clone.id = newId;
    clones.push(clone);
  }

  for (const clone of clones) {
    clone.parentId = clone.parentId ? (idMap.get(clone.parentId) ?? null) : null;
    remapComponentReferences(clone, idMap);
  }

  clones[0]!.parentId = null;

  return clones;
}

/**
 * Point a clone's component references at the copies, not the originals.
 *
 * A node's parent link is not its only reference to another node: a ComponentSet
 * names its default variant, and an instance names both its main component and
 * its active variant. Copying a set while leaving those pointing at the source
 * produces a duplicate whose instances silently render — and follow edits to —
 * the ORIGINAL component, which looks like a copy that ignores every change made
 * to it.
 *
 * A reference to something OUTSIDE the copied subtree stays as it is: duplicating
 * a lone instance must keep it an instance of the same component. The page clone
 * states the same rule for a whole page (`clonePageInto`).
 */
function remapComponentReferences(
  clone: BaseNode,
  idMap: ReadonlyMap<string, string>,
): void {
  const { componentSet, instance } = clone.components;
  if (componentSet?.defaultVariantId !== undefined) {
    componentSet.defaultVariantId =
      idMap.get(componentSet.defaultVariantId) ?? componentSet.defaultVariantId;
  }
  if (instance !== undefined) {
    instance.mainComponentId =
      idMap.get(instance.mainComponentId) ?? instance.mainComponentId;
    if (instance.activeVariantId !== undefined) {
      instance.activeVariantId =
        idMap.get(instance.activeVariantId) ?? instance.activeVariantId;
    }
  }
}

/**
 * Returns the variant children of a ComponentSet — every child carrying the
 * `component` flag. Children are looked up via the caller-supplied callback,
 * so this works equally well over a live `SceneGraph` and a plain
 * `BaseNode[]` snapshot (the .fig import path).
 */
export function getVariantsOf(
  setId: string,
  getChildren: (parentId: string) => Iterable<BaseNode>,
): BaseNode[] {
  const variants: BaseNode[] = [];
  for (const child of getChildren(setId)) {
    if (hasComponent(child, 'component')) variants.push(child);
  }
  return variants;
}

/** Whether a ComponentSet has enough variants to expose its set-level frame. */
export function hasMultipleVariants(
  setId: string,
  getChildren: (parentId: string) => Iterable<BaseNode>,
): boolean {
  return getVariantsOf(setId, getChildren).length >= 2;
}

/**
 * Walks up from `start` (via the caller-supplied parent lookup) and stops at
 * the nearest enclosing ComponentSet. Returns both the Set and the variant
 * (the last node visited before the Set match, which equals `start` when
 * `start` is a direct child of the Set or when the Set match is `start` itself).
 *
 * Parent lookup is abstracted via callback so this works equally well over a
 * live `SceneGraph` (callback wraps `graph.getParent`) and over a plain
 * `Map<id, BaseNode>` snapshot (callback dereferences `node.parentId`). The
 * .fig importer uses the latter pre-graph-construction.
 */
export function findEnclosingComponentSet(
  start: BaseNode,
  getParent: (node: BaseNode) => BaseNode | null,
): { set: BaseNode; variant: BaseNode } | null {
  let variant: BaseNode = start;
  let current: BaseNode | null = start;
  while (current) {
    if (hasComponent(current, 'componentSet')) return { set: current, variant };
    variant = current;
    current = getParent(current);
  }
  return null;
}

/**
 * Bubble up a hit-tested node to the nearest variant (direct child of ComponentSet).
 * Single click on anything inside a component selects the variant, not the set.
 * ComponentSet is only selectable via the layers panel.
 */
export function resolveComponentHitTarget(graph: SceneGraphLike, nodeId: string): string {
  const start = graph.getNode(nodeId);
  if (!start) return nodeId;
  const found = findEnclosingComponentSet(start, (n) => graph.getParent(n.id));
  return found ? found.variant.id : nodeId;
}

export function resolveChildrenIds(graph: SceneGraphLike, node: BaseNode): readonly string[] {
  if (hasComponent(node, 'instance')) {
    const variant = graph.getNode(node.components.instance.activeVariantId);
    if (!variant || !hasComponent(variant, 'children')) return [];
    return graph.getChildIds(variant.id);
  }
  if (hasComponent(node, 'children')) {
    return graph.getChildIds(node.id);
  }
  return [];
}
