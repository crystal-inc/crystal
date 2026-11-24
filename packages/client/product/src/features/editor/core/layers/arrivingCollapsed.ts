/**
 * Containers that should arrive collapsed in the layers panel: content the user
 * did not open themselves, such as an imported page. Marked only while the
 * insertion runs; the panel reads the mark when it sees the node appear.
 */
const arriving = new Map<string, number>();

export async function insertCollapsed<T>(
  ids: Iterable<string>,
  insert: () => T | Promise<T>,
): Promise<T> {
  const marked = [...ids];
  for (const id of marked) arriving.set(id, (arriving.get(id) ?? 0) + 1);
  try {
    return await insert();
  } finally {
    for (const id of marked) {
      const left = (arriving.get(id) ?? 1) - 1;
      if (left > 0) arriving.set(id, left);
      else arriving.delete(id);
    }
  }
}

export function arrivesCollapsed(id: string): boolean {
  return arriving.has(id);
}

/** The ids of nodes that hold other nodes, among `nodes`. */
export function containerIds(
  nodes: readonly { readonly parentId: string | null }[],
): Set<string> {
  const parents = new Set<string>();
  for (const node of nodes) if (node.parentId) parents.add(node.parentId);
  return parents;
}
