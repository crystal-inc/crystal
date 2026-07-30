import type { BaseNode } from '../nodes/types';
import { getCleanupConfig } from '../nodes/typeConfig/accessors';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { devTrace, devTraceObjectId } from '@repo/shared';

/**
 * Two predicates:
 *   1. Universal correctness: `width <= 0 || height <= 0` — applies to types
 *      WITHOUT their own `cleanup.shouldRemove`.
 *   2. Per-type `shouldRemove` from `NodeTypeConfig.cleanup` — optional, used for
 *      content-based cleanup (text uses this for empty PM doc). When present it
 *      DECIDES ALONE, even for a zero-size box: such a type's box is derived
 *      from its content (text auto-resize), and the measure is asynchronous —
 *      a text node the user just typed into can still carry `width = 0` for a
 *      frame or two while the extents read-back catches up. Deciding by the
 *      transient box there deleted a NON-empty text node on a fast
 *      type-then-Escape (the exit-editing cleanup race); content is the ground
 *      truth, the box is an artifact of when the measure landed.
 *
 * Pure — no side effects.
 */
export function shouldCleanupNode(node: BaseNode): boolean {
  const shouldRemove = getCleanupConfig(node).shouldRemove;
  if (shouldRemove) return shouldRemove(node);

  const { width, height } = node.components.transform;
  if (width <= 0 || height <= 0) {
    // A path with real geometry is a legitimate thin shape — a 1px rule or a
    // stroke bar imported with a zero-thickness transform box. Its geometry
    // still paints, so it isn't degenerate. Everything else with a zero-area
    // box is.
    if ((node.components.path?.subPaths.length ?? 0) > 0) return false;
    return true;
  }
  return false;
}

/**
 * Remove the node from the graph if it satisfies `shouldCleanupNode`. Returns
 * true when a removal happened, false otherwise (no node, or kept).
 *
 * Called from explicit lifecycle trigger sites (creation finalize, exit
 * editing, paste, import) — never from a subscribe-hook on the graph. The
 * autoresize system writes `width = 0` while a text node has an empty doc
 * and is being edited; that write does not trigger cleanup because no trigger
 * site fires during typing.
 *
 * Caller is responsible for wrapping the call in `doc.atomic(...)` if a
 * labeled undo entry is required.
 */
export function maybeCleanupNode(
  graph: SceneGraphLike,
  nodeId: string,
): boolean {
  const node = graph.getNode(nodeId);
  if (!node) {
    devTrace('cleanup.skipped-missing-node', () => ({
      graph: devTraceObjectId(graph as object, 'graph-capability'),
      nodeId,
    }));
    return false;
  }
  const shouldCleanup = shouldCleanupNode(node);
  devTrace('cleanup.evaluated', () => ({
    graph: devTraceObjectId(graph as object, 'graph-capability'),
    nodeId,
    type: node.type,
    transform: node.components.transform,
    shouldCleanup,
    childCount: graph.getChildIds(nodeId).length,
  }));
  if (!shouldCleanup) return false;
  // Never let a degeneracy sweep destroy real content. `removeNode` is recursive,
  // so a node that still has children is a (possibly zero-measured) CONTAINER, not
  // an empty leaf — cleaning it would take its whole subtree with it. Keep it; its
  // children stay nested. This is the guarantee an import relies on: the page's root
  // frame holds everything dropped into it, so even if it (or a wrapper) measured as
  // zero-size, the content it contains never disappears with it.
  if (graph.getChildIds(nodeId).length > 0) {
    devTrace('cleanup.skipped-container', () => ({ nodeId }));
    return false;
  }
  devTrace('cleanup.removing-node', () => ({ nodeId, type: node.type }));
  graph.removeNode(nodeId);
  devTrace('cleanup.removed-node', () => ({
    nodeId,
    stillExists: graph.getNode(nodeId) !== undefined,
  }));
  return true;
}
