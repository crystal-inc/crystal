import {
  boundsFromPoints,
  getNodeRotatedVisualBounds,
  getNodeWorldCorners,
  type Bounds,
} from '../geometry';
import { isInertContainer } from '../nodes';
import type { SceneGraphLike } from './SceneGraphLike';

/**
 * The world-space boxes a set of subtrees actually paints: each visible node's
 * rotation-aware VISUAL box (strokes and effect reach included), clipped by
 * every clipping ancestor.
 *
 * The walk starts at `startIds` rather than iterating the node map, so a
 * hidden node suppresses its complete subtree: what a viewer sees, not what
 * the document contains. Inert containers (component sets) are
 * traversal-only: they never paint themselves, so only their children
 * contribute. Shared by every "where is the artwork" question in
 * `contentBounds.ts` and `primaryContent.ts`.
 *
 * `clipRootId` stops the clipping walk at that ancestor (inclusive): what a
 * layer's subtree shows by the layer's own clipping, whatever clips the layer.
 */
export function* visibleVisualBoxes(
  graph: SceneGraphLike,
  startIds: readonly string[],
  clipRootId?: string,
): Generator<Bounds> {
  const stack = [...startIds];
  while (stack.length > 0) {
    const id = stack.pop()!;
    const node = graph.getNode(id);
    if (!node || !node.components.appearance.visible) continue;
    if (!isInertContainer(node)) {
      const visibleBounds = clipVisibleBounds(
        graph,
        id,
        getNodeRotatedVisualBounds(graph, id),
        clipRootId,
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
  clipRootId: string | undefined,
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
    if (parent.id === clipRootId) break;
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
