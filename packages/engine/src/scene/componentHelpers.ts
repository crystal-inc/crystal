import type { BaseNode, NodeComponents } from '../nodes/types';
import { hasComponent } from '../nodes/guards';
import { cloneNodesWithIdentity } from '../nodes/clone';
import {
  createCloneIdentityContext,
  type CloneIdentityContext,
  type CloneMode,
} from '../nodes/cloneMode';
import {
  collectDuplicateIdentityMaps,
  rewriteDuplicateNodeReferences,
  type ClonedNode,
} from '../nodes/duplicateNodeReferences';
import { generateId } from '@repo/shared';
import type { SceneGraphLike } from './SceneGraphLike';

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
  setComponent(setId, 'componentSet', {
    defaultVariantId: variantId,
    variantAxes: [],
  });
  setComponent(variantId, 'componentVariant', { coordinates: {} });
}

export function isInsideComponent(
  graph: SceneGraphLike,
  nodeId: string,
): boolean {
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
    if (
      hasComponent(parent, 'componentSet') ||
      hasComponent(parent, 'componentVariant')
    )
      return true;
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
    !hasComponent(node, 'componentSet') &&
    !hasComponent(node, 'componentVariant') &&
    !isInsideComponentByLookup(node.id, getNode, getParentId)
  );
}

/**
 * True when `node` is an explicit variant and its parent is its ComponentSet.
 */
export function isComponentSetVariant(
  graph: SceneGraphLike,
  node: BaseNode,
): boolean {
  if (!hasComponent(node, 'componentVariant')) return false;
  if (!node.parentId) return false;
  const parent = graph.getNode(node.parentId);
  return parent ? hasComponent(parent, 'componentSet') : false;
}

/** The minimal graph read a subtree clone performs. */
export interface SubtreeCloneGraph {
  getNode(nodeId: string): BaseNode | undefined;
  getDescendants(rootId: string): readonly BaseNode[];
}

/**
 * Snapshot one subtree under fresh node ids, WITHOUT following any reference.
 *
 * Each returned clone still holds the SOURCE ids in its parent link and its
 * component references — pairing them with their sources is the whole point,
 * because the caller decides what the copy of this subtree is allowed to point
 * at. Feed the pairs to `collectDuplicateIdentityMaps` and then every node to
 * `rewriteDuplicateNodeReferences`; a caller copying several subtrees together
 * collects across all of them first, which is what lets one copy reference
 * another.
 *
 * `identity` is supplied rather than created so that a set of subtrees copied
 * together agrees on what each logical layer became.
 */
export function cloneSubtreeWithIdentity(
  graph: SubtreeCloneGraph,
  rootId: string,
  identity: CloneIdentityContext,
): readonly ClonedNode[] {
  const root = graph.getNode(rootId);
  if (!root) return [];

  const originals = [root, ...graph.getDescendants(rootId)];
  const clones = cloneNodesWithIdentity(originals, identity, (node) =>
    componentLayerIdentityScope(graph, node),
  );
  return originals.map((original, index) => {
    const clone = clones[index]!;
    clone.id = generateId();
    return { sourceId: original.id, clone };
  });
}

/**
 * Copy one subtree, complete and self-contained: fresh node ids, and every
 * typed component reference INTO the subtree following the copy.
 *
 * A reference to something OUTSIDE the subtree is left exactly as it is, which
 * is what keeps a duplicated instance an instance of the same component.
 *
 * The page clone (`clonePageInto`, in `@repo/workspace`) states a WEAKER
 * version of the same rule, and the gap is worth knowing before treating the
 * two as one. It re-points four keys — the parent link, a ComponentSet's
 * default variant, and an instance's set and variant — directly on the Y.Map.
 * It does NOT regenerate logical layer ids, and therefore does not re-address
 * `instanceOverrides` layer paths; nor does it touch an override's
 * reference-valued payload, an instanceSwap def's `defaultValue` /
 * `preferredValues`, or a resolved `componentProperties.values`. This function
 * handles all of those through `rewriteDuplicateNodeReferences`.
 *
 * The returned root is DETACHED (`parentId: null`); the caller places it. Nodes
 * follow parents-before-children, and every node is freshly owned, so a caller
 * may mutate what it gets back.
 *
 * Copying several subtrees that reference EACH OTHER needs one shared identity
 * pass instead — see `cloneSubtreeWithIdentity`.
 */
export function deepCloneSubtree(
  graph: SubtreeCloneGraph,
  rootId: string,
  mode: CloneMode,
): BaseNode[] {
  const identity = createCloneIdentityContext(mode);
  const cloned = cloneSubtreeWithIdentity(graph, rootId, identity);
  if (cloned.length === 0) return [];

  const maps = collectDuplicateIdentityMaps(cloned, identity);
  const clones = cloned.map(({ clone }) =>
    rewriteDuplicateNodeReferences(clone, maps),
  );
  clones[0] = { ...clones[0]!, parentId: null };
  return clones;
}

function componentLayerIdentityScope(
  graph: Pick<SceneGraphLike, 'getNode'>,
  node: BaseNode,
): string {
  let current: BaseNode | undefined = node;
  const visited = new Set<string>();
  while (current?.parentId) {
    if (visited.has(current.parentId)) break;
    visited.add(current.parentId);
    const parent = graph.getNode(current.parentId);
    if (!parent) break;
    if (hasComponent(parent, 'componentSet')) return parent.id;
    current = parent;
  }
  // A layer outside a component family has no correspondence to preserve with
  // another concrete node. Its own node id gives it a private namespace.
  return node.id;
}

/**
 * Returns the explicit variant children of a ComponentSet. Children are looked up via the caller-supplied callback,
 * so this works equally well over a live `SceneGraph` and a plain
 * `BaseNode[]` snapshot (the .fig import path).
 */
export function getVariantsOf(
  setId: string,
  getChildren: (parentId: string) => Iterable<BaseNode>,
): BaseNode[] {
  const variants: BaseNode[] = [];
  for (const child of getChildren(setId)) {
    if (hasComponent(child, 'componentVariant')) variants.push(child);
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
export function resolveComponentHitTarget(
  graph: SceneGraphLike,
  nodeId: string,
): string {
  const start = graph.getNode(nodeId);
  if (!start) return nodeId;
  const found = findEnclosingComponentSet(start, (n) => graph.getParent(n.id));
  return found ? found.variant.id : nodeId;
}

export function resolveChildrenIds(
  graph: SceneGraphLike,
  node: BaseNode,
): readonly string[] {
  if (hasComponent(node, 'children')) {
    return graph.getChildIds(node.id);
  }
  return [];
}
