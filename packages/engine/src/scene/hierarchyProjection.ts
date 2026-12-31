import { SYS_PARENT_ID, SYS_PLACEMENT } from './keys';
import type { ObserverBatch } from './observerBatch';
import type { NodeIndex } from './NodeIndex';
import type { RecentChanges } from './RecentChanges';
import type { SceneShadow } from './SceneShadow';

/** Wire keys whose changes can affect the effective hierarchy: the legacy
 * parent link and the composite placement that carries it (see
 * `./hierarchyPlacement`). The sibling index alone never moves a node. */
export function affectsHierarchy(key: string): boolean {
  return key === SYS_PARENT_ID || key === SYS_PLACEMENT;
}

/**
 * When the committed forest has no projected links, only a new or moved
 * link can close a cycle. Follow the FINAL links (including newly inserted
 * wrappers) once per ancestor. Any uncertainty sends the batch through the
 * ordinary cycle/orphan projection. Added nodes already index their own
 * links, so only existing nodes need an explicit move after publication.
 */
export function canonicalMoves(
  changes: ObserverBatch['nodeChanges'],
  nodes: SceneShadow,
  readParent: (id: string) => unknown,
  childrenOf: (id: string) => Iterable<string>,
  canMaterialize: (id: string) => boolean,
): ReadonlyMap<string, string | null> | null {
  const links = new Map<string, string | null>();
  for (const [id, { op }] of changes) {
    if (op === 'recreated') return null;
    if (op === 'removed') {
      // Unwrapping can remove a parent and move its children out together.
      for (const child of childrenOf(id)) {
        const childOp = changes.get(child)?.op;
        if (childOp !== 'removed' && childOp !== 'touched') return null;
      }
      continue;
    }
    const parent = readParent(id);
    if (parent !== null) {
      if (typeof parent !== 'string' || parent === id) return null;
      const parentOp = changes.get(parent)?.op;
      if (
        parentOp === 'removed' ||
        (!nodes.has(parent) && parentOp !== 'added')
      )
        return null;
    }
    if (op === 'added') {
      if (!canMaterialize(id)) return null;
    } else {
      const previous = nodes.get(id);
      if (!previous) return null;
      if (parent === previous.parentId) continue;
    }
    links.set(id, parent);
  }
  const visited = new Map<string, string>();
  for (const start of links.keys()) {
    let id: string | null = start;
    while (id !== null && !visited.has(id)) {
      visited.set(id, start);
      const parent = links.get(id);
      id = parent === undefined ? nodes.get(id)!.parentId : parent;
    }
    if (id !== null && visited.get(id) === start) return null;
  }
  return links;
}

export function applyCanonicalMoves(
  batch: ObserverBatch,
  moves: ReadonlyMap<string, string | null>,
  shadow: SceneShadow,
  index: NodeIndex,
  recentChanges: RecentChanges,
): void {
  for (const [id, parentId] of moves) {
    const node = shadow.get(id);
    if (!node) continue;
    const previousParentId = node.parentId;
    if (previousParentId === parentId) continue;
    index.indexMove(id, previousParentId, parentId);
    shadow.set(id, { ...node, parentId });
    batch.parentChanges.add(id);
    batch.parentsAffected.add(previousParentId);
    batch.parentsAffected.add(parentId);
    batch.reparented.set(id, { previousParentId, parentId });
    recentChanges.recordFullChange(id, node);
  }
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
