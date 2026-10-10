import { assignNumberedNodeNames } from './assignNumberedNodeNames';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { BaseNode } from '../nodes/types';
import { resolveDropPoint } from '../scene/hierarchy';
import { attachTransientChildren } from '../svg-import/attachTransientChildren';
import { cloneTransientSubtree } from '../svg-import/cloneTransientSubtree';
import { maybeAbsorbAfterPlace } from './absorbOverlappingNodes';

export interface InsertAtWorldPointOptions {
  /**
   * Optional predicate to filter the candidate parent frame. Receives the
   * frame found at (worldX, worldY); return `false` to fall back to root
   * insertion. Default: any frame found is accepted.
   *
   * Used by callers that have type-or-component-specific parenting rules
   * (e.g. createInstance skips frames that are component sets, components,
   * or descend from a component).
   */
  parentPredicate?: (parent: BaseNode) => boolean;
  /** Keep a name explicitly authored by an API/import caller. */
  preserveName?: boolean;
  /** Skip `attachTransientChildren` (parser-emitted `_children` subtree). Default: false. */
  skipTransientChildren?: boolean;
  /** Skip `maybeAbsorbAfterPlace`. Default: false. */
  skipAbsorb?: boolean;
}

/**
 * Insert a pre-built `BaseNode` at a world coordinate.
 *
 * The node's `transform.x` / `transform.y` are set to place the root at the
 * given world point — adjusted by the parent's world offset when parented
 * into a frame, so the on-screen position matches regardless of nesting.
 * Pass `(worldX, worldY)` representing where you want the root to land in
 * world space; any pre-existing values on `node.components.transform.x/y`
 * are ignored.
 *
 * Steps:
 *  1. Find the frame containing (worldX, worldY) via `findFrameAtPoint`.
 *  2. If `parentPredicate` rejects the frame, fall back to root.
 *  3. Set `node.components.transform.x/y` — either to (worldX, worldY) at
 *     root, or to the parent-local equivalent when nested.
 *  4. `graph.addNode(node, parentId?)`.
 *  5. If the node carries a transient `_children` subtree (e.g. from
 *     `parseSvg`), recursively attach descendants via `attachTransientChildren`.
 *  6. `maybeAbsorbAfterPlace` — section nodes absorb overlapping siblings.
 *
 * The caller wraps the call in their own atomic boundary
 * (`doc.atomic(...)` or `state.commit(...)`) when grouped undo matters.
 *
 * `node` must already have an `id` (e.g. from `createNode`). The function
 * mutates `node.components.transform` — pass a fresh node, not one already
 * in the graph.
 *
 * Returns the inserted node's id.
 */
export function insertAtWorldPoint(
  graph: SceneGraphLike,
  node: BaseNode,
  worldX: number,
  worldY: number,
  opts: InsertAtWorldPointOptions = {},
): string {
  const { parentId, localX, localY } = resolveDropPoint(
    graph,
    worldX,
    worldY,
    opts.parentPredicate,
  );
  node.components.transform = {
    ...node.components.transform,
    x: localX,
    y: localY,
  };
  const transient = (node as { _children?: BaseNode[] })._children;
  if (!opts.skipTransientChildren && transient?.length) {
    // Parser trees may be reused. Clone before naming so their authored
    // descendants stay untouched and every insertion gets fresh identities.
    (node as { _children?: BaseNode[] })._children = transient.map((child) =>
      cloneTransientSubtree(child, node.id),
    );
  }
  if (!opts.preserveName) {
    const named: BaseNode[] = [];
    const pending = [node];
    while (pending.length > 0) {
      const current = pending.pop()!;
      named.push(current);
      if (opts.skipTransientChildren) continue;
      const children = (current as { _children?: BaseNode[] })._children;
      if (children)
        for (let index = children.length - 1; index >= 0; index--)
          pending.push(children[index]!);
    }
    assignNumberedNodeNames(graph, named);
  }
  graph.addNode(node, parentId ?? undefined);
  if (!opts.skipTransientChildren)
    attachTransientChildren(graph, node, node.id);
  if (!opts.skipAbsorb) {
    maybeAbsorbAfterPlace(graph, node.id);
  }
  return node.id;
}
