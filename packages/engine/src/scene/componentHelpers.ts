import { readPublishedNativeRevision } from './SceneGraph';
import type {
  BaseNode,
  SceneNodeSnapshot,
  NodeComponents,
} from '../nodes/types';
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
import { generateId, createCacheScope } from '@repo/shared';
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

type NodeLookup = (id: string) => SceneNodeSnapshot | undefined;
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
  getNode(nodeId: string): SceneNodeSnapshot | undefined;
  getDescendants(rootId: string): readonly SceneNodeSnapshot[];
}

export type SubtreeCloner = (rootId: string) => readonly ClonedNode[];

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
  return withClonedSubtrees(graph, identity, (clone) => clone(rootId));
}

/** One synchronous forest owns ancestry reuse. Foreign/live reads keep their
 * scalar sequence. Each revision stores only visited parent IDs, bounded by
 * the published hierarchy; exit and failure release them through CacheScope. */
export function withClonedSubtrees<T>(
  graph: SubtreeCloneGraph,
  identity: CloneIdentityContext,
  calculate: (clone: SubtreeCloner) => T,
): T {
  let scope: ReturnType<typeof createCacheScope> | undefined;
  let nearestSets: Map<string, string | null> | undefined;
  let version: number | undefined;
  const memoAtRevision = (
    currentVersion: number,
  ): Map<string, string | null> => {
    if (!scope) {
      scope = createCacheScope();
      nearestSets = scope.map<string, string | null>();
    }
    if (version !== currentVersion) {
      nearestSets!.clear();
      version = currentVersion;
    }
    return nearestSets!;
  };
  let active = true;
  try {
    return calculate((rootId) => {
      if (!active) throw new Error('Subtree clone calculation has ended');
      const root = graph.getNode(rootId);
      if (!root) return [];
      const originals = [root, ...graph.getDescendants(rootId)];
      const clones = cloneNodesWithIdentity(originals, identity, (node) =>
        componentLayerIdentityScope(graph, node, memoAtRevision),
      );
      return originals.map((original, index) => {
        const clone = clones[index]!;
        clone.id = generateId();
        return { sourceId: original.id, clone };
      });
    });
  } finally {
    active = false;
    scope?.dispose();
  }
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
  memoAtRevision?: (version: number) => Map<string, string | null>,
): string {
  let current: BaseNode | undefined = node;
  const visited = new Set<string>();
  let memo: Map<string, string | null> | undefined;
  let path: string[] | undefined;
  let owner: string | null = null;
  while (current?.parentId) {
    if (current === node && memoAtRevision) {
      const source = readPublishedNativeRevision(graph);
      // Native slots are own, protected data. Prototype slots can still run
      // user getters, so that case retains the exact scalar read sequence.
      if (source?.complete && !('componentSet' in Object.prototype)) {
        memo = memoAtRevision(source.version);
        path = [];
      }
    }
    if (visited.has(current.parentId)) break;
    visited.add(current.parentId);
    const known = memo?.get(current.parentId);
    if (known !== undefined) {
      owner = known;
      break;
    }
    const parent = graph.getNode(current.parentId);
    if (!parent) break;
    if (hasComponent(parent, 'componentSet')) {
      if (!memo) return parent.id;
      owner = parent.id;
      memo.set(current.parentId, owner);
      break;
    }
    path?.push(current.parentId);
    current = parent;
  }
  if (memo && path) for (const id of path) memo.set(id, owner);
  // A layer outside a family keeps its own namespace; only family ancestry,
  // never the final per-node scope, is shared within one clone calculation.
  return owner === null ? node.id : owner;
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
