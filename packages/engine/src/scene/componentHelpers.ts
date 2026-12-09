import type { BaseNode, NodeComponents } from '../nodes/types';
import { hasComponent } from '../nodes/guards';
import { getAutoFitPadding } from '../nodes/typeConfig/accessors';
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
  const parentId = getParentId(nodeId);
  return (
    parentId != null &&
    isInComponentDefinitionByLookup(parentId, getNode, getParentId)
  );
}

/** Includes the node itself. A caller scanning one unchanged graph may share ancestry results. */
export function isInComponentDefinitionByLookup(
  nodeId: string,
  getNode: NodeLookup,
  getParentId: ParentIdLookup,
  memo?: Map<string, boolean>,
): boolean {
  const cached = memo?.get(nodeId);
  if (cached !== undefined) return cached;
  const path = new Set<string>();
  let current: string | null | undefined = nodeId;
  let inside = false;
  while (current != null && !path.has(current)) {
    const known = memo?.get(current);
    if (known !== undefined) {
      inside = known;
      break;
    }
    path.add(current);
    const node = getNode(current);
    if (!node) break;
    if (
      hasComponent(node, 'componentSet') ||
      hasComponent(node, 'componentVariant')
    ) {
      inside = true;
      break;
    }
    current = getParentId(current);
  }
  if (memo) for (const id of path) memo.set(id, inside);
  return inside;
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
 * Snapshot one subtree under fresh node ids; references still hold SOURCE ids.
 * Rewrite them with `collectDuplicateIdentityMaps` (across every subtree copied
 * together) then `rewriteDuplicateNodeReferences`.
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
 * Copy one subtree: references INTO it follow the copy, references outside stay
 * put (a duplicated instance keeps its component). The root comes back detached
 * (`parentId: null`), parents before children.
 */
export function deepCloneSubtree(
  graph: SubtreeCloneGraph,
  rootId: string,
  mode: CloneMode,
): BaseNode[] {
  return deepCloneForest(graph, [rootId], mode)[0]!;
}

/**
 * Copy disjoint subtrees as one forest. References between copied roots follow
 * their copies; references outside the forest stay put. Each result subtree
 * retains its input order and has a detached root. Missing roots yield `[]`.
 */
export function deepCloneForest(
  graph: SubtreeCloneGraph,
  rootIds: readonly string[],
  mode: CloneMode,
): BaseNode[][] {
  const identity = createCloneIdentityContext(mode);
  const forest = rootIds.map((rootId) =>
    cloneSubtreeWithIdentity(graph, rootId, identity),
  );
  const sources = new Set<string>();
  for (const subtree of forest)
    for (const { sourceId } of subtree) {
      if (sources.has(sourceId))
        throw new Error('A clone forest must contain disjoint subtrees');
      sources.add(sourceId);
    }
  const maps = collectDuplicateIdentityMaps(forest.flat(), identity);
  return forest.map((subtree) => {
    const clones = subtree.map(({ clone }) =>
      rewriteDuplicateNodeReferences(clone, maps),
    );
    if (clones[0]) clones[0] = { ...clones[0], parentId: null };
    return clones;
  });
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
 * The inset an auto-fitting container leaves around the union of `children`,
 * its direct children: its configured padding, except that a Component Set
 * with fewer than two variants hugs them.
 */
export function autoFitInset(
  node: BaseNode,
  children: Iterable<BaseNode>,
): number {
  return hasComponent(node, 'componentSet') &&
    !hasMultipleVariants(node.id, () => children)
    ? 0
    : getAutoFitPadding(node);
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
