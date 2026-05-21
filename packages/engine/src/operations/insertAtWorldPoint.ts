import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { BaseNode } from '../nodes/types';
import { findFrameAtPoint } from '../scene/hierarchy';
import { getParentWorldOffset } from '../geometry/worldTransform';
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
  const rawFrameId = findFrameAtPoint(graph, worldX, worldY);
  const rawFrame = rawFrameId ? graph.getNode(rawFrameId) : null;
  const accept = rawFrame ? (opts.parentPredicate?.(rawFrame) ?? true) : false;
  const frameId = accept ? rawFrameId : null;

  if (frameId) {
    const offset = getParentWorldOffset(graph, frameId);
    node.components.transform = { ...node.components.transform, x: worldX - offset.x, y: worldY - offset.y };
    graph.addNode(node, frameId);
  } else {
    node.components.transform = { ...node.components.transform, x: worldX, y: worldY };
    graph.addNode(node);
  }

  if (!opts.skipTransientChildren) {
    // Clone the transient subtree with fresh ids before attaching. Callers
    // that hold parsed trees in state (`pendingDrop`, AI retries) may pass
    // the same source tree multiple times — without cloning, the second
    // attach would call `graph.addNode` with ids already present in the
    // graph and crash. Cloning makes every insert produce its own copy.
    const transient = (node as { _children?: BaseNode[] })._children;
    if (transient && transient.length > 0) {
      (node as { _children?: BaseNode[] })._children = transient.map((c) =>
        cloneTransientSubtree(c, node.id),
      );
    }
    attachTransientChildren(graph, node, node.id);
  }
  if (!opts.skipAbsorb) {
    maybeAbsorbAfterPlace(graph, node.id);
  }
  return node.id;
}
