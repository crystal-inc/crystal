/**
 * The boxes the selection chrome draws and the transform handles ride — ONE per
 * SCOPE, measured from the live (presence-aware) transforms.
 *
 * WHY PER SCOPE. A selection splits into scopes — groups of selected nodes that
 * share a parent — and each of them transforms as its own rigid body: a rotation
 * turns each about its own centre, a resize grows each from its own anchor.
 * MEASURED (probe R5): the number of boxes a user sees equals the number of
 * scopes. Drawing one box over the whole selection put the rotate control on a
 * centre neither group turns about, so grabbing it moved both groups around
 * points that were not under the handle.
 *
 * WHY IT LIVES HERE and not beside either consumer: the chrome producer draws
 * these boxes and the interaction hit-tests handles on them, and if the two
 * measured a box each they would agree only on the cases anybody checks by hand.
 * `collectSelectionChrome` and `buildSelectionHitGeometry` both call this.
 *
 * THE BOX FRAME IS ONE QUESTION, ASKED ONCE. `isSingleElementSelection` (engine)
 * owns the measured rule: the box turns with its content only when the selection
 * is exactly one element; from two upward every scope's box is axis-aligned,
 * even when its members share a rotation. The single-element box therefore
 * carries BOTH of that element's angles — a node the model sheared is a
 * parallelogram and its outline has to hug it — while every other box carries
 * neither.
 *
 * ONE FORMULA, NO BRANCH. Each box is the bounding rectangle of its members'
 * corners MEASURED IN THE BOX'S OWN FRAME, then expressed back in world space.
 * At the axis-aligned frame that is the plain world AABB; at a lone element's
 * own frame its corners are exactly the rectangle `(0,0)..(w,h)`, so the box
 * comes out as that element's own box to the last bit. A branch would have been
 * two derivations that have to agree.
 */
import {
  boundsFromPoints,
  getRotatedCornersWorld,
  invertAffine,
  mapAffinePoint,
  transformAffine,
  type Affine2D,
  type Point,
  type WorldTransformCache,
} from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import { isSingleElementSelection, resolveScopes, type Scope } from '@repo/engine/selection';
import type { PresenceProvider } from '../../core/PresenceProvider';
import { getEffectiveLocalSize, getEffectiveWorldTransform } from '../../core/effectiveTransform';
import type { ChromeWorldBox } from './selectionGeometry';

/** One scope together with the world box drawn around it. */
export interface SelectionScopeBox {
  /** The scope as the gesture layer needs it — members, parent, parent affine. */
  readonly scope: Scope;
  /** The world box the chrome draws and the handles ride. */
  readonly box: ChromeWorldBox;
}

export interface SelectionScopeBoxInputs {
  selectedIds: Set<string>;
  graph: SceneGraphLike;
  presence: PresenceProvider;
  worldTransformCache: WorldTransformCache;
}

/** The box frame's LINEAR part: rotation and shear about the world origin. */
function frameAffine(rotationDeg: number, skewDeg: number): Affine2D {
  return transformAffine({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    rotation: rotationDeg,
    skew: skewDeg,
  });
}

/**
 * Split the selection into scopes and measure each one's world box.
 *
 * Scope order follows `resolveScopes` — the parent's first appearance in the
 * selection — so an index into this array is stable for the whole gesture and is
 * what the hit test reports back as "the box whose handle you grabbed".
 *
 * A scope whose members have all disappeared from the graph, or whose box is
 * non-finite, is dropped: there is nothing to draw and nothing to grab.
 */
export function selectionScopeBoxes(
  inputs: SelectionScopeBoxInputs,
): readonly SelectionScopeBox[] {
  const { selectedIds, graph, presence, worldTransformCache } = inputs;
  if (selectedIds.size === 0) return [];

  const scopes = resolveScopes([...selectedIds], graph);
  if (scopes.length === 0) return [];

  // The frame is read from the LIVE transform, not from the scope snapshot: a
  // rotation gesture turns the lone element it is dragging, and a box measured
  // against the committed angle would stay behind for the whole drag.
  let rotationDeg = 0;
  let skewDeg = 0;
  if (isSingleElementSelection(scopes)) {
    const onlyId = scopes[0]!.members[0]!.id;
    const world = getEffectiveWorldTransform(graph, worldTransformCache, presence, onlyId);
    rotationDeg = world.rotation;
    skewDeg = world.skew;
  }

  const toFrame = invertAffine(frameAffine(rotationDeg, skewDeg));
  const fromFrame = frameAffine(rotationDeg, skewDeg);

  const out: SelectionScopeBox[] = [];
  for (const scope of scopes) {
    const framePoints: Point[] = [];
    for (const member of scope.members) {
      const node = graph.getNode(member.id);
      if (!node) continue;
      const size = getEffectiveLocalSize(graph, presence, member.id) ?? node.components.transform;
      const world = getEffectiveWorldTransform(graph, worldTransformCache, presence, member.id);
      for (const corner of getRotatedCornersWorld(
        world.x,
        world.y,
        size.width,
        size.height,
        world.rotation,
        world.skew,
      )) {
        framePoints.push(mapAffinePoint(toFrame, corner));
      }
    }
    if (framePoints.length === 0) continue;

    const bounds = boundsFromPoints(framePoints);
    if (!Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)) continue;

    // The box's centre is the frame-space centre carried back to world; its
    // origin is the UNROTATED top-left the wire and `getRotatedCornersWorld`
    // both speak, which is the centre less half the size.
    const centre = mapAffinePoint(fromFrame, {
      x: bounds.x + bounds.width / 2,
      y: bounds.y + bounds.height / 2,
    });
    out.push({
      scope,
      box: {
        x: centre.x - bounds.width / 2,
        y: centre.y - bounds.height / 2,
        width: bounds.width,
        height: bounds.height,
        rotation: rotationDeg,
        skew: skewDeg,
      },
    });
  }
  return out;
}
