/**
 * Pure helpers for keyboard-driven selection navigation (Cmd+A scope, Tab /
 * Shift+Tab sibling cycling, Esc parent-bubble). Stateless — every helper
 * takes a `SceneGraphLike` and returns an id list the caller hands to
 * `setSelection`. Hidden / locked nodes are filtered out so navigation
 * never lands on an invisible target.
 */

import type { SceneGraphLike } from '@repo/engine/scene';

function filterVisible(graph: SceneGraphLike, ids: readonly string[]): readonly string[] {
  return ids.filter((id) => {
    const n = graph.getNode(id);
    return !!n && n.components.appearance.visible && !n.components.appearance.locked;
  });
}

/**
 * Resolve the "current scope" for Cmd+A:
 *   - no selection → all root-level nodes
 *   - single shared parent → that parent's children
 *   - multi-parent selection → falls back to root
 *
 * Never recurses into grandchildren.
 */
export function currentScopeChildren(
  graph: SceneGraphLike,
  selectedIds: ReadonlySet<string>,
): readonly string[] {
  if (selectedIds.size === 0) return filterVisible(graph, graph.getRootIds());
  const parents = new Set<string | null>();
  for (const id of selectedIds) {
    const n = graph.getNode(id);
    parents.add(n?.parentId ?? null);
  }
  if (parents.size !== 1) return filterVisible(graph, graph.getRootIds());
  const [parentId] = [...parents];
  return filterVisible(graph, graph.getChildIds(parentId));
}

/** Next sibling of `id` (wraps around). Empty when the node has no siblings. */
export function nextSibling(graph: SceneGraphLike, id: string): readonly string[] {
  const n = graph.getNode(id);
  if (!n) return [];
  const siblings = graph.getChildIds(n.parentId);
  const i = siblings.indexOf(id);
  if (i < 0 || siblings.length < 2) return [];
  return [siblings[(i + 1) % siblings.length]];
}

/** Previous sibling of `id` (wraps around). Empty when the node has no siblings. */
export function prevSibling(graph: SceneGraphLike, id: string): readonly string[] {
  const n = graph.getNode(id);
  if (!n) return [];
  const siblings = graph.getChildIds(n.parentId);
  const i = siblings.indexOf(id);
  if (i < 0 || siblings.length < 2) return [];
  return [siblings[(i - 1 + siblings.length) % siblings.length]];
}

/**
 * For Esc: if every selected node shares a single non-root parent, return that
 * parent's id. Otherwise return an empty list (caller clears the selection).
 */
export function uniqueParentOrClear(
  graph: SceneGraphLike,
  ids: readonly string[],
): readonly string[] {
  if (ids.length === 0) return [];
  const parents = new Set<string | null>();
  for (const id of ids) {
    const n = graph.getNode(id);
    if (!n) return [];
    parents.add(n.parentId);
  }
  if (parents.size !== 1) return [];
  const [parentId] = [...parents];
  return parentId === null ? [] : [parentId];
}
