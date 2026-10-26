import { SYS_PARENT_ID, SYS_PLACEMENT } from './keys';
import type { NodeOp } from './observerBatch';

/** Wire keys whose changes can affect the effective hierarchy: the legacy
 * parent link and the composite placement that carries it (see
 * `./hierarchyPlacement`). The sibling index alone never moves a node. */
export function affectsHierarchy(key: string): boolean {
  return key === SYS_PARENT_ID || key === SYS_PLACEMENT;
}

/** Adding below an existing parent or removing a leaf preserves a complete,
 * canonical forest. Other changes must use the full parent projection. */
export function preservesCanonicalForest(
  changes: ReadonlyMap<string, { readonly op: NodeOp }>,
  nodes: ReadonlyMap<string, unknown>,
  readParent: (id: string) => unknown,
  hasChildren: (id: string) => boolean,
): boolean {
  for (const [id, { op }] of changes) {
    if (op === 'removed') {
      if (hasChildren(id)) return false;
      continue;
    }
    if (op !== 'added') return false;
    const parentId = readParent(id);
    if (parentId === null) continue;
    if (
      typeof parentId !== 'string' ||
      parentId === id ||
      !nodes.has(parentId) ||
      changes.get(parentId)?.op === 'removed'
    ) return false;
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
  const parents = new Map<string, string | null>();
  for (const [id, node] of nodes) {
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
      walkOf.set(id, walk);
      id = parents.get(id) ?? null;
    }
    if (id === null || walkOf.get(id) !== walk) continue;
    // `id` is on this walk's cycle; go once around it to find the cut.
    let cut = id;
    for (let at = parents.get(id)!; at !== id; at = parents.get(at)!) {
      if (at < cut) cut = at;
    }
    parents.set(cut, null);
  }
  return parents;
}
