import type { SceneGraphLike } from "./SceneGraphLike";
import type { BaseNode, NodeId } from '../nodes/types';
import type { Bounds } from '../geometry/types';
import { hasComponent } from '../nodes/guards';
import { canAcceptChildInGraph, getParentingConfig, isInertContainer } from '../nodes/typeConfig';
import { overlapsFrame } from '../geometry/bounds';
import { getParentWorldOffset } from '../geometry/worldTransform';

/**
 * Returns the deepest frame whose bounds contain the given world-space point.
 * Traverses with accumulated parent offsets so nested frames work correctly.
 */
export function findFrameAtPoint(
  graph: SceneGraphLike,
  worldX: number,
  worldY: number,
): string | null {
  const rootIds = graph.getRootIds();

  const search = (
    id: string,
    offsetX: number,
    offsetY: number,
  ): string | null => {
    const n = graph.getNode(id);
    if (!n || !n.components.appearance.visible) return null;

    const t = n.components.transform;
    const nx = offsetX + t.x;
    const ny = offsetY + t.y;

    if (hasComponent(n, 'children')) {
      const children = graph.getChildIds(id);
      for (let i = children.length - 1; i >= 0; i--) {
        const hit = search(children[i]!, nx, ny);
        if (hit) return hit;
      }
    }

    if (!getParentingConfig(n).acceptsChildren) return null;
    if (isInertContainer(n)) return null;
    if (
      worldX >= nx &&
      worldX <= nx + t.width &&
      worldY >= ny &&
      worldY <= ny + t.height
    )
      return id;
    return null;
  };

  for (let i = rootIds.length - 1; i >= 0; i--) {
    const hit = search(rootIds[i]!, 0, 0);
    if (hit) return hit;
  }
  return null;
}

/**
 * Resolve a world-space drop point into `(parentId, localX, localY)`:
 *
 *  1. Locate the deepest frame containing the point via `findFrameAtPoint`.
 *  2. Apply `parentPredicate` to that frame (e.g. skip ComponentSets) —
 *     a `false` result falls back to root.
 *  3. Subtract the parent's world offset so coordinates land in local space.
 *
 * Pure read — does NOT mutate the graph or insert anything. Shared by the
 * real `insertAtWorldPoint` (which inserts the node after this resolves)
 * and the LocalScene preview interpreter (which only needs the resolved
 * coordinates to position a ghost).
 */
export function resolveDropPoint(
  graph: SceneGraphLike,
  worldX: number,
  worldY: number,
  parentPredicate?: (parent: BaseNode) => boolean,
): { parentId: string | null; localX: number; localY: number } {
  const rawFrameId = findFrameAtPoint(graph, worldX, worldY);
  const rawFrame = rawFrameId ? graph.getNode(rawFrameId) : null;
  const accept = rawFrame ? (parentPredicate?.(rawFrame) ?? true) : false;
  const parentId = accept ? rawFrameId : null;
  const offset = getParentWorldOffset(graph, parentId);
  return { parentId, localX: worldX - offset.x, localY: worldY - offset.y };
}

/**
 * Returns the deepest container that the dragged bounds overlap.
 */
export function findDropTargetContainer(
  graph: SceneGraphLike,
  draggedBounds: Bounds,
  excludeIds: Set<string>,
  overlapThreshold: number,
  isEscapeLocked?: (nodeId: string, frameId: string) => boolean,
  lockedNodeId?: string,
): string | null {
  if (draggedBounds.width * draggedBounds.height <= 0) return null;
  const rootIds = graph.getRootIds();

  const search = (
    id: string,
    parentWorldX: number,
    parentWorldY: number,
  ): string | null => {
    const node = graph.getNode(id);
    if (!node || !node.components.appearance.visible || excludeIds.has(id))
      return null;
    if (lockedNodeId && isEscapeLocked?.(lockedNodeId, id)) return null;

    const t = node.components.transform;
    const worldX = parentWorldX + t.x;
    const worldY = parentWorldY + t.y;

    if (hasComponent(node, 'children')) {
      const children = graph.getChildIds(id);
      for (let i = children.length - 1; i >= 0; i--) {
        const result = search(children[i]!, worldX, worldY);
        if (result) return result;
      }
    }

    if (!getParentingConfig(node).acceptsChildren) return null;
    // Check if this frame can accept the dragged node
    if (lockedNodeId) {
      const draggedNode = graph.getNode(lockedNodeId);
      if (draggedNode) {
        if (!canAcceptChildInGraph(graph, node, draggedNode)) return null;
      }
    }
    return overlapsFrame(
      draggedBounds,
      { x: worldX, y: worldY, width: t.width, height: t.height },
      overlapThreshold,
    )
      ? id
      : null;
  };

  for (let i = rootIds.length - 1; i >= 0; i--) {
    const result = search(rootIds[i]!, 0, 0);
    if (result) return result;
  }
  return null;
}

/**
 * Filter `ids` down to the "top-level" subset — those whose `parentId` is
 * either null (document root) or NOT also in the input set.
 *
 * Used by multi-target operations (auto-layout wrap, createComponent, future
 * group/wrap variants) to drop descendants of selected ancestors so the op
 * acts only on the outermost nodes of the selection. Without this, a
 * selection that spans a parent AND its child would wrap the child twice
 * (once inside its parent, once as a sibling — bug class the helper exists
 * to prevent).
 *
 * Pure graph traversal — no rendering, no selection-store, no UI concept;
 * lives in engine so any package can rely on it. Empty input → empty output.
 */
export function filterToTopLevel(
  graph: SceneGraphLike,
  ids: Iterable<NodeId>,
): NodeId[] {
  const set = new Set(ids);
  return [...set].filter((id) => {
    const node = graph.getNode(id);
    if (!node || !node.parentId) return true;
    return !set.has(node.parentId as NodeId);
  });
}

/**
 * Resolve a selection to the nodes a STYLE edit (fill / stroke / effects) should
 * land on.
 *
 * A box-less container (`getParentingConfig(node).boxless` — a group) owns no
 * paintable box of its own; it is transparent for style and forwards a fill /
 * stroke / effects edit down to the paintable descendants it wraps (a group has
 * no body, so its own effect casts from nothing — the edit must land where it
 * renders). So for each id:
 *
 *  - box-less container → RECURSE into its children (the group itself is never
 *    a style target — it has no box to paint), and
 *  - any other node → it IS a style target; STOP (do not recurse). A nested
 *    frame holds its own fill, so it's a target, not a passthrough — we never
 *    reach into a frame's children.
 *
 * Recursion therefore passes ONLY through box-less groups and stops at the
 * first real paintable node. Order follows the selection then child order;
 * duplicates (a group and one of its own children both selected) collapse to
 * one entry. Pure graph query — no UI, no selection-store. Empty input, an
 * empty group, and ids missing from the graph all contribute nothing.
 */
export function resolveStyleTargetIds(
  graph: SceneGraphLike,
  ids: readonly NodeId[],
): NodeId[] {
  const out: NodeId[] = [];
  const seen = new Set<NodeId>();

  const visit = (id: NodeId): void => {
    const node = graph.getNode(id);
    if (!node) return;
    if (getParentingConfig(node).boxless) {
      for (const childId of graph.getChildIds(id)) visit(childId as NodeId);
      return;
    }
    if (seen.has(id)) return;
    seen.add(id);
    out.push(id);
  };

  for (const id of ids) visit(id);
  return out;
}
