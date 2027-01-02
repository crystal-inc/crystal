/**
 * Pure helpers for Cmd+A scope, Tab / Shift+Tab sibling cycling and
 * Enter / Shift+Enter hierarchy navigation. Stateless:
 * every helper takes a `SceneGraphLike` and returns an id list the caller
 * hands to `setSelection`. Hidden / locked nodes are filtered out so navigation
 * never lands on an invisible target.
 */

import type { SceneGraphLike } from '@repo/engine/scene';

/** Whether keyboard navigation may land on `id`: it exists, is visible and is unlocked. */
function isNavigable(graph: SceneGraphLike, id: string): boolean {
  const n = graph.getNode(id);
  return (
    !!n && n.components.appearance.visible && !n.components.appearance.locked
  );
}

function filterVisible(
  graph: SceneGraphLike,
  ids: readonly string[],
): readonly string[] {
  return ids.filter((id) => isNavigable(graph, id));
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

/**
 * The first navigable sibling of `id` stepping `direction` from it (wraps
 * around). Empty when no other sibling is navigable.
 */
function stepSibling(
  graph: SceneGraphLike,
  id: string,
  direction: 1 | -1,
): readonly string[] {
  const n = graph.getNode(id);
  if (!n) return [];
  const siblings = graph.getChildIds(n.parentId);
  const i = siblings.indexOf(id);
  if (i < 0) return [];
  for (let step = 1; step < siblings.length; step++) {
    const candidate =
      siblings[(i + direction * step + siblings.length) % siblings.length];
    if (isNavigable(graph, candidate)) return [candidate];
  }
  return [];
}

/** Next navigable sibling of `id` (wraps around). */
export function nextSibling(
  graph: SceneGraphLike,
  id: string,
): readonly string[] {
  return stepSibling(graph, id, 1);
}

/** Previous navigable sibling of `id` (wraps around). */
export function prevSibling(
  graph: SceneGraphLike,
  id: string,
): readonly string[] {
  return stepSibling(graph, id, -1);
}

/** True when `next` names exactly the ids already selected, in any order. */
function sameIds(
  next: readonly string[],
  selectedIds: ReadonlySet<string>,
): boolean {
  return (
    next.length === selectedIds.size && next.every((id) => selectedIds.has(id))
  );
}

/**
 * Enter: each selected container is replaced by its selectable children; a
 * selected leaf stays selected. Empty when nothing would change, so the
 * caller can leave the key to whoever else owns it (text editing).
 */
export function childrenOfSelection(
  graph: SceneGraphLike,
  selectedIds: ReadonlySet<string>,
): readonly string[] {
  const next: string[] = [];
  const seen = new Set<string>();
  const add = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    next.push(id);
  };
  for (const id of selectedIds) {
    const children = filterVisible(graph, graph.getChildIds(id));
    if (children.length === 0) add(id);
    else for (const child of children) add(child);
  }
  return sameIds(next, selectedIds) ? [] : next;
}

/**
 * Shift+Enter: each selected layer is replaced by its parent, once per parent;
 * a top-level layer stays selected. Empty when nothing would change.
 */
export function parentsOfSelection(
  graph: SceneGraphLike,
  selectedIds: ReadonlySet<string>,
): readonly string[] {
  const next: string[] = [];
  const seen = new Set<string>();
  for (const id of selectedIds) {
    const node = graph.getNode(id);
    if (!node) continue;
    const target = node.parentId ?? id;
    if (seen.has(target)) continue;
    seen.add(target);
    next.push(target);
  }
  return sameIds(next, selectedIds) ? [] : next;
}
