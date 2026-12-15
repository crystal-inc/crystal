import { createNodeWorldAffineReader } from '../geometry/affine';
import {
  getNodeRotatedVisualBounds,
  padVisualBounds,
} from '../geometry/bounds';
import type { Bounds } from '../geometry/types';
import { getNodeWorldCornerBounds } from '../geometry/worldCorners';
import { isInertContainer, type BaseNode } from '../nodes';
import type { SceneGraphLike } from './SceneGraphLike';

function createVisualBoxQuery(graph: SceneGraphLike) {
  // Reads remain valid only for this framing operation on this graph view.
  const nodeReader = { getNode: memoizeRead((id) => graph.getNode(id)) };
  const worldAffine = createNodeWorldAffineReader(nodeReader);
  const cornerBounds = memoizeRead((id) =>
    getNodeWorldCornerBounds(nodeReader, id, undefined, worldAffine),
  );

  return {
    ...nodeReader,
    getParent: memoizeRead((id) => graph.getParent(id)),
    getChildIds(id: string) {
      return graph.getChildIds(id);
    },
    cornerBounds,
    visualBounds(node: BaseNode, id: string): Bounds {
      const bounds = cornerBounds(id);
      return bounds
        ? padVisualBounds(node, bounds)
        : { x: 0, y: 0, width: 0, height: 0 };
    },
  };
}

function memoizeRead<T>(read: (id: string) => T): (id: string) => T {
  const values = new Map<string, T>();
  return (id) => {
    if (!values.has(id)) values.set(id, read(id));
    return values.get(id)!;
  };
}

type VisualBoxQuery = ReturnType<typeof createVisualBoxQuery>;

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
 */
export function* visibleVisualBoxes(
  graph: SceneGraphLike,
  startIds: readonly string[],
): Generator<Bounds> {
  yield* paintedSubtreeBoxes(
    {
      getNode: (id) => graph.getNode(id),
      getParent: (id) => graph.getParent(id),
      getChildIds: (id) => graph.getChildIds(id),
      cornerBounds: (id) => getNodeWorldCornerBounds(graph, id),
      visualBounds: (_node, id) => getNodeRotatedVisualBounds(graph, id),
    },
    startIds,
  );
}

export function* framingVisualBoxes(
  graph: SceneGraphLike,
  ids: readonly string[],
): Generator<Bounds> {
  const query = createVisualBoxQuery(graph);
  const selection = { ids: new Set(ids), consistentHierarchy: true };
  const visibleRoots: string[] = [];
  for (const id of selection.ids) {
    const node = query.getNode(id);
    if (!node) continue;
    yield query.visualBounds(node, id);
    if (!node.components.appearance.visible) continue;
    visibleRoots.push(id);
    yield* paintedSubtreeBoxes(
      query,
      query.getChildIds(id),
      id,
      selection.ids.size > 1 ? selection : undefined,
    );
  }

  // A read-only adapter can expose child edges that disagree with its parent
  // chain. In that case each named root needs its own complete clipping walk.
  if (!selection.consistentHierarchy) {
    for (const id of visibleRoots) {
      yield* paintedSubtreeBoxes(query, query.getChildIds(id), id);
    }
  }
}

function* paintedSubtreeBoxes(
  query: VisualBoxQuery,
  startIds: readonly string[],
  clipRootId?: string,
  selection?: { ids: ReadonlySet<string>; consistentHierarchy: boolean },
): Generator<Bounds> {
  const stack = [
    { ids: startIds, next: startIds.length, parentId: clipRootId },
  ];
  const visited = clipRootId === undefined ? undefined : new Set<string>();
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    if (frame.next === 0) {
      stack.pop();
      continue;
    }
    const id = frame.ids[--frame.next]!;
    const node = query.getNode(id);
    if (!node || !node.components.appearance.visible) continue;
    if (selection) {
      if (query.getParent(id)?.id !== frame.parentId) {
        selection.consistentHierarchy = false;
      }
      // The named layer has its own full box and its subtree has fewer clips
      // when walked from that layer. Its contribution covers this branch.
      if (selection.ids.has(id)) continue;
    }
    if (visited?.has(id)) continue;
    visited?.add(id);
    if (!isInertContainer(node)) {
      const visibleBounds = clipVisibleBounds(
        query,
        id,
        query.visualBounds(node, id),
        clipRootId,
      );
      if (visibleBounds) yield visibleBounds;
    }
    const children = query.getChildIds(id);
    if (children.length > 0) {
      stack.push({ ids: children, next: children.length, parentId: id });
    }
  }
}

function clipVisibleBounds(
  query: VisualBoxQuery,
  id: string,
  visualBounds: Bounds,
  clipRootId: string | undefined,
): Bounds | null {
  let visible: Bounds | null = visualBounds;
  let parent = query.getParent(id);
  const visited = new Set<string>();
  while (visible && parent && !visited.has(parent.id)) {
    visited.add(parent.id);
    if (parent.components.children?.clipContent === true) {
      const bounds = query.cornerBounds(parent.id);
      if (!bounds) return null;
      visible = intersectBounds(visible, bounds);
    }
    // A named layer's own clipping is the outer boundary for its subtree.
    if (parent.id === clipRootId) break;
    parent = query.getParent(parent.id);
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
