import type { BaseNode } from '../nodes/types';
import { getCleanupConfig } from '../nodes/typeConfig/accessors';
import type { SceneGraphLike } from '../scene/SceneGraphLike';

/**
 * Two predicates composed by OR:
 *   1. Universal correctness: `width <= 0 || height <= 0` — applies to every type.
 *   2. Per-type `validate` from `NodeTypeConfig.cleanup` — optional, used for
 *      content-based cleanup (text uses this for empty PM doc).
 *
 * Pure — no side effects.
 */
export function shouldCleanupNode(node: BaseNode): boolean {
  const { width, height } = node.components.transform;
  if (width <= 0 || height <= 0) {
    // A path with real geometry is a legitimate thin shape — a 1px rule or a
    // stroke bar imported with a zero-thickness transform box. Its geometry
    // still paints, so it isn't degenerate. Everything else with a zero-area
    // box is.
    if ((node.components.path?.subPaths.length ?? 0) > 0) return false;
    return true;
  }
  return getCleanupConfig(node).validate?.(node) ?? false;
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
export function maybeCleanupNode(graph: SceneGraphLike, nodeId: string): boolean {
  const node = graph.getNode(nodeId);
  if (!node) return false;
  if (!shouldCleanupNode(node)) return false;
  // Never let a degeneracy sweep destroy real content. `removeNode` is recursive,
  // so a node that still has children is a (possibly zero-measured) CONTAINER, not
  // an empty leaf — cleaning it would take its whole subtree with it. Keep it; its
  // children stay nested. This is the guarantee an import relies on: the page's root
  // frame holds everything dropped into it, so even if it (or a wrapper) measured as
  // zero-size, the content it contains never disappears with it.
  if (graph.getChildIds(nodeId).length > 0) return false;
  graph.removeNode(nodeId);
  return true;
}
