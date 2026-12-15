import type { SceneGraphLike } from './SceneGraphLike';
import { nodeWorldAffine, type Affine2D } from '../geometry/affine';
import type { Point } from '../geometry/types';
import { hasComponent } from '../nodes/guards';
import type { BaseNode } from '../nodes/types';
import { autoLayoutPaintOrder } from '../layout/stacking';
import { getHitTestConfig, isInertContainer } from '../nodes/typeConfig';
import {
  nodeBoxDistance,
  nodeClipContainsPoint,
  nodeShapeDistance,
  onNodeOutlineBand,
} from './shapeHit';

/**
 * The box a node is DRAWN in, for a node whose own transform is not the whole
 * story: today an INSTANCE, whose box follows the component it renders rather
 * than the frame that references it, and so changes size when its source does
 * while the frame's own `width`/`height` sit still.
 *
 * A `node` for the size and a `worldAffine` for the placement, because those are
 * the two halves of a box and neither is recoverable from the other. It is
 * structurally what a `ResolvedSceneTarget` already carries, and what the hover
 * outline is already drawn from, so a caller that supplies this to the hit test
 * hands both of them the same box by construction.
 */
export interface EffectiveNodeBox {
  readonly node: BaseNode;
  readonly worldAffine: Affine2D;
}

/**
 * Depth-first hit test. Returns the deepest visible node at the given point.
 *
 * A node is hit where it is DRAWN, not where its box is: the point is measured
 * against the node's own contour; through `nodeShapeDistance`, which honours
 * rotation, skew, corner radii, a path's fill rule and its holes, and the band
 * a visible stroke paints outside the outline. A node that draws no contour of
 * its own (text, groups, instances) is measured against its BOX instead, and a
 * slice against the band along that box's outline: both through the node's own
 * affine (`nodeBoxDistance`, `onNodeOutlineBand`), so a block that is turned,
 * skewed, mirrored or carried by a turned ancestor is grabbed where it is drawn
 * and not in an upright rectangle beside it.
 *
 * `grabTolerance` (world space, default 0) is how far OUTSIDE that region the
 * pointer may still be and count as on it: the small forgiveness a canvas owes
 * anyone aiming at a hairline or the tip of a star. It is a DISTANCE, uniform
 * around every shape, so it follows a rotated element round its own edges and
 * rounds off at a corner instead of granting half again as much diagonally. It
 * does not reach a slice, whose band is its own (see `sliceOutlineTolerance`).
 *
 * `sliceOutlineTolerance` (world space, default 0): width of the outline band
 * along which a slice is considered hit. Slice interiors are click-through.
 *
 * `fullHitIds` (optional): nodes whose outline-only hit semantics are bypassed
 * for this call; the full bounds are hittable. Pass the current selection set
 * so an already-selected slice stays the hit target when the user clicks or
 * starts a drag inside its interior (lets them move it from anywhere).
 *
 * `candidateIds` (optional): when provided, all of a node's OWN HIT work, its
 * world affine and contour solve, is performed only for nodes in this set.
 * A clipped ancestor still resolves its affine once to gate its descendants;
 * that is clip-chain work, not a hit probe for the ancestor. Recursion is
 * pruned only by an explicit transformed clip boundary; an
 * unclipped child may lie outside its parent's AABB, so we otherwise still walk
 * every node in z-order, but a non-candidate can never be the hit
 * (its AABB doesn't contain the point by construction of the candidate set), so
 * none of that own-hit work runs for it. Feed the spatial index's hit at the point to
 * make the per-node cost O(candidates) while preserving exact behavior. Omitting
 * it checks every node (legacy).
 *
 * `effectiveBox` (optional): asked, per node, for the box that node is actually
 * drawn in when its own transform does not say; see {@link EffectiveNodeBox}.
 * `null` (or an absent callback) means the node's own size and placement are the
 * truth, which is every node but an instance.
 *
 * `lockedLayers` (default `'hit'`): what a locked layer is to this probe. A
 * caller that samples what is DRAWN (the eyedropper, a comment's anchor) keeps
 * it hittable. A caller that PICKS a layer to act on passes `'pass-through'`:
 * a lock means "leave this alone on the canvas", so the layer and everything
 * inside it are skipped as if hidden, and the point resolves to whatever lies
 * beneath, or to the parent. The Layers panel is the way back to it. This is
 * `isLockedOnCanvas` walked from the top down.
 */
export function hitTest(
  graph: SceneGraphLike,
  worldPoint: Point,
  sliceOutlineTolerance = 0,
  fullHitIds?: ReadonlySet<string>,
  candidateIds?: ReadonlySet<string>,
  grabTolerance = 0,
  effectiveBox?: (id: string) => EffectiveNodeBox | null,
  lockedLayers: 'hit' | 'pass-through' = 'hit',
): string | null {
  const rootIds = graph.getRootIds();
  // A spatial candidate needs its ancestors for visibility and clipping, even
  // when those ancestors are not candidates themselves. This is a structural
  // filter, never an AABB prune: an unclipped child may paint outside its parent.
  const candidateBranches =
    candidateIds === undefined ? undefined : new Set<string>();
  if (candidateIds !== undefined && candidateBranches) {
    for (const candidateId of candidateIds) {
      let id: string | null = candidateId;
      while (id !== null && !candidateBranches.has(id)) {
        const node: BaseNode | undefined = graph.getNode(id);
        if (!node) break;
        candidateBranches.add(id);
        id = node.parentId;
      }
    }
  }

  // Probe children in reverse paint order, then their parent. Keeping the
  // sibling cursor allows a topmost hit to finish without enumerating its peers.
  const stack: {
    ids: readonly string[];
    next: number;
    parentHit: string | null;
  }[] = [{ ids: rootIds, next: rootIds.length, parentHit: null }];
  while (stack.length) {
    const frame = stack[stack.length - 1]!;
    let hitId: string | null;
    if (frame.next === 0) {
      stack.pop();
      hitId = frame.parentHit;
    } else {
      const id = frame.ids[--frame.next]!;
      if (candidateBranches && !candidateBranches.has(id)) continue;
      const node = graph.getNode(id);
      if (!node?.components.appearance.visible) continue;
      if (lockedLayers === 'pass-through' && node.components.appearance.locked)
        continue;
      hitId =
        !isInertContainer(node) && (!candidateIds || candidateIds.has(id))
          ? id
          : null;
      if (
        hasComponent(node, 'children') &&
        (!node.components.children.clipContent ||
          nodeClipContainsPoint(node, nodeWorldAffine(graph, id), worldPoint))
      ) {
        const ids = autoLayoutPaintOrder(node, graph.getChildIds(id));
        if (ids.length) {
          stack.push({ ids, next: ids.length, parentHit: hitId });
          continue;
        }
      }
    }
    if (
      hitId !== null &&
      nodeHitDistance(
        graph,
        hitId,
        worldPoint,
        sliceOutlineTolerance,
        fullHitIds,
        grabTolerance,
        effectiveBox,
      ) <= grabTolerance
    ) {
      return hitId;
    }
  }
  return null;
}

/**
 * The smallest `grabTolerance` at which `hitTest` would take this point for
 * this node: `0` when the pointer is already on it, `Infinity` when no
 * tolerance ever will.
 *
 * This is the ONE statement of what a node offers a pointer, and `hitTest` is
 * it compared against the tolerance in force. A caller that must ORDER several
 * nodes by how near they are, so the closest grabbable one wins rather than
 * the topmost, asks the same question here and gets an answer it can sort,
 * with no second description of a node's reach to drift from the first.
 *
 * A SLICE answers `0` or `Infinity` and nothing between: its band is its own
 * `sliceOutlineTolerance` and no amount of grab tolerance widens it, so there
 * is no reach at which it becomes grabbable if it is not already.
 *
 * `maxDistance` is how far to look. Every answer is either within it or
 * `Infinity`: a caller never has to check the number it gets back against the
 * reach it asked about.
 *
 * Visibility, inert containers and z-order are the traversal's business, not
 * this function's: it answers for the node's geometry alone.
 */
export function nodeHitDistance(
  graph: SceneGraphLike,
  id: string,
  worldPoint: Point,
  sliceOutlineTolerance = 0,
  fullHitIds?: ReadonlySet<string>,
  maxDistance = Infinity,
  effectiveBox?: (id: string) => EffectiveNodeBox | null,
): number {
  const node = graph.getNode(id);
  if (!node) return Infinity;

  // ONE placement, read once and used by whichever rule this node falls under,
  // so the box a click takes and the contour it takes are placed by the same
  // matrix, and neither can be measured in a frame the other doesn't know about.
  const worldAffine = nodeWorldAffine(graph, id);
  // The box may be somebody else's; the contour is always this node's own.
  // Whether the node has a contour AT ALL is likewise its own question, so a
  // node standing in for an instance cannot lend the instance a shape the
  // instance does not draw.
  //
  // Asked only on the branches that use it. Resolving an instance's effective
  // root is a graph walk of its own, and the great majority of candidates are
  // ordinary shapes that answer from their contour and never reach a box.
  const boxOf = (): EffectiveNodeBox =>
    effectiveBox?.(id) ?? { node, worldAffine };

  if (getHitTestConfig(node).outlineOnly && !fullHitIds?.has(id)) {
    const { node: boxNode, worldAffine: boxAffine } = boxOf();
    return onNodeOutlineBand(
      boxNode,
      boxAffine,
      worldPoint,
      sliceOutlineTolerance,
    )
      ? 0
      : Infinity;
  }

  const shape = nodeShapeDistance(node, worldAffine, worldPoint, maxDistance);
  if (shape !== null) return shape;
  const { node: boxNode, worldAffine: boxAffine } = boxOf();
  const distance = nodeBoxDistance(boxNode, boxAffine, worldPoint);
  return distance > maxDistance ? Infinity : distance;
}
