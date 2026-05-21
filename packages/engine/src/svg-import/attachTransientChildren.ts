import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { BaseNode } from '../nodes/types';

/**
 * Walk a parser-emitted tree and attach descendants to the scene graph.
 *
 * `parseSvg` returns a `BaseNode` with a transient `_children: BaseNode[]` field
 * carrying the subtree. After the top-level node is inserted into the graph
 * (by the caller), this function recursively inserts each descendant with the
 * correct parentId, then deletes the field.
 *
 * The field exists only between parsing and insertion — it never persists.
 */
export function attachTransientChildren(
  graph: SceneGraphLike,
  parent: object,
  parentId: string,
): void {
  const transient = (parent as { _children?: BaseNode[] })._children;
  if (transient === undefined) return;
  for (const child of transient) {
    graph.addNode(child, parentId);
    attachTransientChildren(graph, child, child.id);
  }
  // Always clear the field — keeps the post-condition clean regardless of
  // whether the array was empty or had entries.
  delete (parent as { _children?: unknown })._children;
}
