import { assignNumberedNodeNames } from './assignNumberedNodeNames';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { BaseNode } from '../nodes/types';
import type { Point } from '../geometry/types';
import { canAcceptChildInGraph } from '../nodes/typeConfig';
import { findInsertionTarget } from '../scene/hierarchy';
import { localPositionForWorldBox } from '../geometry/worldTransform';
import { attachTransientChildren } from '../svg-import/attachTransientChildren';
import { cloneTransientSubtree } from '../svg-import/cloneTransientSubtree';
import { maybeAbsorbAfterPlace } from './absorbOverlappingNodes';

export interface InsertAtWorldPointOptions {
  /**
   * A parenting rule on top of the child-type rule, e.g. createInstance skips
   * component sets, components and anything inside a component. A refused
   * container yields to its nearest accepting ancestor.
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
 * `(worldX, worldY)` is where the node's box origin lands in world space; any
 * pre-existing `node.components.transform.x/y` is ignored.
 *
 * Steps:
 *  1. Resolve parent and local position via `resolveWorldPointPlacement`.
 *  2. `graph.addNode(node, parentId?)`.
 *  3. If the node carries a transient `_children` subtree (e.g. from
 *     `parseSvg`), recursively attach descendants via `attachTransientChildren`.
 *  4. `maybeAbsorbAfterPlace`: section nodes absorb overlapping siblings.
 *
 * The caller wraps the call in their own atomic boundary
 * (`doc.atomic(...)` or `state.commit(...)`) when grouped undo matters.
 *
 * `node` must already have an `id` (e.g. from `createNode`). The function
 * mutates `node.components.transform`: pass a fresh node, not one already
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
  const { parentId, position } = resolveWorldPointPlacement(
    graph,
    node,
    { x: worldX, y: worldY },
    opts.parentPredicate,
  );
  node.components.transform = { ...node.components.transform, ...position };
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
  // One write for the whole tree. A write per layer sorts the layers already
  // in the parent again for each new one, seconds for a drawing of thousands.
  graph.batchUpdate(() => {
    graph.addNode(node, parentId ?? undefined);
    if (!opts.skipTransientChildren)
      attachTransientChildren(graph, node, node.id);
  });
  if (!opts.skipAbsorb) {
    maybeAbsorbAfterPlace(graph, node.id);
  }
  return node.id;
}

/**
 * Where `insertAtWorldPoint` puts `node` with its box origin at `world`: the
 * container from `findInsertionTarget` and the local position that keeps the
 * box where it was asked to land, also under a rotated or scaled parent. Pure
 * read, shared with previews so a ghost lands where the commit will.
 */
export function resolveWorldPointPlacement(
  graph: SceneGraphLike,
  node: BaseNode,
  world: Point,
  parentPredicate?: (parent: BaseNode) => boolean,
): { parentId: string | null; position: Point } {
  const parentId = findInsertionTarget(graph, world, {
    accepts: (parent) =>
      canAcceptChildInGraph(graph, parent, node) &&
      (parentPredicate?.(parent) ?? true),
  });
  const { width, height } = node.components.transform;
  return {
    parentId,
    position: localPositionForWorldBox(
      graph,
      { ...world, width, height },
      parentId,
    ),
  };
}
