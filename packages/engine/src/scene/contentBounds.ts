import {
  boundsFromPoints,
  getNodeRotatedVisualBounds,
  getNodeWorldCorners,
  unionBounds,
  type Bounds,
} from '../geometry';
import { isInertContainer } from '../nodes';
import type { SceneGraphLike } from './SceneGraphLike';

/**
 * World-space bounding box enclosing everything a page actually paints, or
 * `null` for a page with no visible content.
 *
 * The walk starts at the ordered roots rather than iterating the node map so a
 * hidden ancestor suppresses its complete subtree — matching what a viewer
 * sees, not what the document contains. Inert containers (component sets) are
 * traversal-only: they never paint themselves, so only their children
 * contribute. Per-node geometry is the rotation-aware VISUAL box, so strokes
 * and effect reach are inside the result.
 *
 * Independent of any viewport: this answers "how big is the artwork", which is
 * what zoom-to-fit, full-page export and offscreen preview framing all need.
 */
export function getVisibleContentBounds(graph: SceneGraphLike): Bounds | null {
  return unionBounds(visibleVisualBoxes(graph));
}

function* visibleVisualBoxes(graph: SceneGraphLike): Generator<Bounds> {
  const stack = [...graph.getRootIds()];
  while (stack.length > 0) {
    const id = stack.pop()!;
    const node = graph.getNode(id);
    if (!node || !node.components.appearance.visible) continue;
    if (!isInertContainer(node)) {
      const visibleBounds = clipVisibleBounds(
        graph,
        id,
        getNodeRotatedVisualBounds(graph, id),
      );
      if (visibleBounds) yield visibleBounds;
    }
    stack.push(...graph.getChildIds(id));
  }
}

function clipVisibleBounds(
  graph: SceneGraphLike,
  id: string,
  visualBounds: Bounds,
): Bounds | null {
  let visible: Bounds | null = visualBounds;
  let parent = graph.getParent(id);
  const visited = new Set<string>();
  while (visible && parent && !visited.has(parent.id)) {
    visited.add(parent.id);
    if (parent.components.children?.clipContent === true) {
      const corners = getNodeWorldCorners(graph, parent.id);
      if (!corners) return null;
      visible = intersectBounds(visible, boundsFromPoints(corners));
    }
    parent = graph.getParent(parent.id);
  }
  return visible;
}

function intersectBounds(left: Bounds, right: Bounds): Bounds | null {
  const x = Math.max(left.x, right.x);
  const y = Math.max(left.y, right.y);
  const maxX = Math.min(left.x + left.width, right.x + right.width);
  const maxY = Math.min(left.y + left.height, right.y + right.height);
  if (maxX < x || maxY < y) return null;
  return { x, y, width: maxX - x, height: maxY - y };
}
