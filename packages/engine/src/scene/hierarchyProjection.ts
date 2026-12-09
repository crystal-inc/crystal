import { SYS_PARENT_ID, SYS_PLACEMENT } from './keys';
import type { NodeOp } from './observerBatch';

/** Wire keys whose changes can affect the effective hierarchy: the legacy
 * parent link and the composite placement that carries it (see
 * `./hierarchyPlacement`). The sibling index alone never moves a node. */
export function affectsHierarchy(key: string): boolean {
  return key === SYS_PARENT_ID || key === SYS_PLACEMENT;
}

/** A removal keeps a canonical forest canonical when it orphans nobody: every
 * child the node had is removed by the same batch (a whole subtree goes). */
export function removalOrphansNone(
  changes: ReadonlyMap<string, { readonly op: NodeOp }>,
  children: Iterable<string>,
): boolean {
  for (const child of children)
    if (changes.get(child)?.op !== 'removed') return false;
  return true;
}

/** Added subtrees can attach to a canonical forest without reprojecting the
 * page. Follow each new link once, accepting a chain only when it reaches a
 * root, a surviving old node, or a previously checked chain. */
export function preservesCanonicalForest(
  changes: ReadonlyMap<string, { readonly op: NodeOp }>,
  nodes: ReadonlyMap<string, unknown>,
  readParent: (id: string) => unknown,
  childrenOf: (id: string) => Iterable<string>,
  canMaterialize: (id: string) => boolean,
): boolean {
  const visited = new Map<string, string>();
  for (const [start, { op }] of changes) {
    if (op === 'removed') {
      if (!removalOrphansNone(changes, childrenOf(start))) return false;
      continue;
    }
    if (op !== 'added') return false;
    let id = start;
    while (!visited.has(id)) {
      visited.set(id, start);
      const parent = readParent(id);
      if (parent === null) break;
      if (typeof parent !== 'string' || parent === id) return false;
      const parentOp = changes.get(parent)?.op;
      if (nodes.has(parent) && parentOp !== 'removed') break;
      if (
        parentOp !== 'added' ||
        visited.get(parent) === start ||
        !canMaterialize(parent)
      )
        return false;
      id = parent;
    }
  }
  return true;
}

/**
 * Project CRDT parent intent into a rooted forest without writing repairs.
 * Missing, non-string and self parents fall back to root. Cut the smallest
 * node id's outgoing edge in each cycle; arrival order cannot affect the cut.
 * Transforms retain their authored local values under the effective parent.
 * Call-local O(nodes) scratch; the SceneGraph owns the resulting read mirror.
 */
export function projectParentLinks(
  nodes: ReadonlyMap<string, { readonly parentId: unknown }>,
  readParent: (id: string, node: { readonly parentId: unknown }) => unknown = (
    _id,
    node,
  ) => node.parentId,
): Map<string, string | null> {
  const steps = projectParentLinksInSteps(nodes, Infinity, readParent);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/**
 * {@link projectParentLinks}, suspending after every `stepNodes` node visits so
 * a caller can spread a large projection over several tasks. `nodes` must not
 * change while the projection is suspended.
 */
export function* projectParentLinksInSteps(
  nodes: ReadonlyMap<string, { readonly parentId: unknown }>,
  stepNodes: number,
  readParent: (id: string, node: { readonly parentId: unknown }) => unknown = (
    _id,
    node,
  ) => node.parentId,
): Generator<void, Map<string, string | null>, void> {
  let visits = 0;
  const parents = new Map<string, string | null>();
  for (const [id, node] of nodes) {
    if (++visits >= stepNodes) {
      visits = 0;
      yield;
    }
    const raw = readParent(id, node);
    parents.set(
      id,
      typeof raw === 'string' && raw !== id && nodes.has(raw) ? raw : null,
    );
  }

  // One walk per unvisited start, marked with that walk's number: a node
  // carrying an earlier walk's mark is already settled, the current walk's mark
  // closes a cycle. Shared marks keep this O(nodes) with no per-walk scratch.
  const walkOf = new Map<string, number>();
  let walk = 0;
  for (const start of parents.keys()) {
    if (walkOf.has(start)) continue;
    walk++;
    let id: string | null = start;
    while (id !== null && !walkOf.has(id)) {
      if (++visits >= stepNodes) {
        visits = 0;
        yield;
      }
      walkOf.set(id, walk);
      id = parents.get(id) ?? null;
    }
    if (id === null || walkOf.get(id) !== walk) continue;
    // `id` is on this walk's cycle; go once around it to find the cut.
    let cut = id;
    for (let at = parents.get(id)!; at !== id; at = parents.get(at)!) {
      if (++visits >= stepNodes) {
        visits = 0;
        yield;
      }
      if (at < cut) cut = at;
    }
    parents.set(cut, null);
  }
  return parents;
}
