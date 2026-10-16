import { SYS_PARENT_ID } from './keys';

/** Wire keys whose changes can affect the effective hierarchy. */
export function affectsHierarchy(key: string): boolean {
  return key === SYS_PARENT_ID;
}

/**
 * Project CRDT parent intent into a rooted forest without writing repairs.
 * Missing, non-string and self parents fall back to root. Cut the smallest
 * node id's outgoing edge in each cycle; arrival order cannot affect the cut.
 * Transforms retain their authored local values under the effective parent.
 * `containsParent` may include a previously rooted forest when projecting only
 * appended nodes. External parents are terminal: callers must prove their old
 * links cannot point back into this projection.
 * Call-local O(nodes) scratch; the SceneGraph owns the resulting read mirror.
 */
export function projectParentLinks(
  nodes: ReadonlyMap<string, { readonly parentId: unknown }>,
  readParent: (id: string, node: { readonly parentId: unknown }) => unknown = (
    _id,
    node,
  ) => node.parentId,
  containsParent: (id: string) => boolean = (id) => nodes.has(id),
): Map<string, string | null> {
  const parents = new Map<string, string | null>();
  for (const [id, node] of nodes) {
    const raw = readParent(id, node);
    parents.set(
      id,
      typeof raw === 'string' && raw !== id && containsParent(raw) ? raw : null,
    );
  }

  const done = new Set<string>();
  for (const start of parents.keys()) {
    if (done.has(start)) continue;
    const path: string[] = [];
    const positions = new Map<string, number>();
    let id: string | null = start;
    while (id !== null && !done.has(id) && !positions.has(id)) {
      positions.set(id, path.length);
      path.push(id);
      id = parents.get(id) ?? null;
    }
    if (id !== null && positions.has(id)) {
      let cut = id;
      for (let i = positions.get(id)!; i < path.length; i++) {
        if (path[i]! < cut) cut = path[i]!;
      }
      parents.set(cut, null);
    }
    for (const visited of path) done.add(visited);
  }
  return parents;
}
