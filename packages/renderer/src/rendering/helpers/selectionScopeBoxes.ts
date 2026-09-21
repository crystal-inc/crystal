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
 * WHY IT LIVES HERE and not beside any one consumer: the chrome producer draws
 * these boxes, the interaction hit-tests handles on them, and the selection
 * handler grabs their interiors to drag the selection — and if each measured a
 * box of its own they would agree only on the cases anybody checks by hand.
 * `collectSelectionChrome`, `buildSelectionHitGeometry` and
 * `hitTestSelectionScopeBoxes` (below) all read this one derivation, so what the
 * user sees, what the user can resize, and what the user can drag are one answer.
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
  affineBoxCenter,
  affineBoxTransform,
  boundsFromPoints,
  invertAffine,
  isFiniteAffine,
  isFiniteAffineBox,
  isFinitePoint,
  mapAffinePoint,
  type Affine2D,
  type Point,
  type WorldTransformCache,
} from '@repo/engine/geometry';
import type { ResolvedSceneTarget, SceneGraphLike } from '@repo/engine/scene';
import {
  isSingleElementSelection,
  resolveScopes,
  type Scope,
} from '@repo/engine/selection';
import type { PresenceProvider } from '../../core/PresenceProvider';
import {
  createEffectiveTransformFrame,
  getEffectiveWorldCorners,
} from '../../core/effectiveTransform';
import type { ChromeWorldBox } from './selectionGeometry';
import { effectiveWorldBox } from './effectiveWorldBox';
import {
  resolvedTargetSelectionBox,
  resolvedTargetWorldCorners,
} from '../../selection/resolvedSelectionGeometry';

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
  transformFrame?: ReturnType<typeof createEffectiveTransformFrame>;
  /** Effective geometry for concrete instance roots in this selection. */
  resolvedNodeTargets?: ReadonlyMap<string, ResolvedSceneTarget>;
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
  const {
    selectedIds,
    graph,
    presence,
    worldTransformCache,
    transformFrame = createEffectiveTransformFrame(presence.getLocalPresence()),
    resolvedNodeTargets,
  } = inputs;
  if (selectedIds.size === 0) return [];

  const scopes = resolveScopes([...selectedIds], graph);
  if (scopes.length === 0) return [];
  if (isSingleElementSelection(scopes)) {
    const scope = scopes[0]!;
    if (!isFiniteAffine(scope.parentWorld)) return [];
    const memberId = scope.members[0]!.id;
    const resolved = resolvedNodeTargets?.get(memberId);
    const box = resolved
      ? (resolvedTargetSelectionBox(resolved)?.box ?? null)
      : effectiveWorldBox(
          graph,
          worldTransformCache,
          presence,
          memberId,
          transformFrame,
        );
    return box ? [{ scope, box }] : [];
  }

  // A committed root-level scope is already expressed in world space:
  // `resolveScopes` measured the axis-aligned union of the members' TURNED
  // corners into `scope.bounds`, and the scope's parent transform is the
  // identity — so that union already is the box this function would rebuild.
  // Re-walking every member to map the same four corners again is what makes
  // a large flat import (10k paths is the standing stress case) expensive.
  //
  // The gate reads the frame's single captured presence rather than asking the
  // provider again: `transformFrame` IS that one immutable read, and a second
  // one could observe a different gesture frame. Resolved instance geometry
  // keeps the full path below because it can differ from the committed box.
  if (
    transformFrame.presence === null &&
    (resolvedNodeTargets?.size ?? 0) === 0 &&
    scopes.every((scope) => scope.parentId === null)
  ) {
    const committed: SelectionScopeBox[] = [];
    for (const scope of scopes) {
      const box = {
        x: scope.bounds.x,
        y: scope.bounds.y,
        width: scope.bounds.width,
        height: scope.bounds.height,
        rotation: 0,
        skew: 0,
      };
      // Same contract as the general path: a scope with nothing finite to
      // draw is dropped rather than published. Members far enough apart to
      // overflow their own union are the case that reaches this.
      if (isFiniteAffine(scope.parentWorld) && isFiniteAffineBox(box)) {
        committed.push({ scope, box });
      }
    }
    return committed;
  }

  type WorldCorners = readonly [Point, Point, Point, Point];
  const cornerCache = new Map<string, WorldCorners | null>();
  const readCorners = (nodeId: string): WorldCorners | null => {
    const cached = cornerCache.get(nodeId);
    if (cached !== undefined || cornerCache.has(nodeId)) return cached ?? null;
    const resolved = resolvedNodeTargets?.get(nodeId);
    const corners = resolved
      ? resolvedTargetWorldCorners(resolved)
      : getEffectiveWorldCorners(
          graph,
          worldTransformCache,
          presence,
          nodeId,
          transformFrame,
        );
    cornerCache.set(nodeId, corners);
    return corners;
  };

  const frame = {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    rotation: 0,
    skew: 0,
  };
  const fromFrame = affineBoxTransform(frame);
  if (!isFiniteAffineBox(frame) || !isFiniteAffine(fromFrame)) return [];

  let toFrame: Affine2D;
  try {
    toFrame = invertAffine(fromFrame);
  } catch {
    return [];
  }
  if (!isFiniteAffine(toFrame)) return [];

  const out: SelectionScopeBox[] = [];
  for (const scope of scopes) {
    if (!isFiniteAffine(scope.parentWorld)) continue;
    const framePoints: Point[] = [];
    let validScope = true;
    for (const member of scope.members) {
      const node = graph.getNode(member.id);
      if (!node) continue;
      const corners = readCorners(member.id);
      if (!corners || !corners.every(isFinitePoint)) {
        validScope = false;
        break;
      }
      const mappedCorners = corners.map((corner) =>
        mapAffinePoint(toFrame, corner),
      );
      if (!mappedCorners.every(isFinitePoint)) {
        validScope = false;
        break;
      }
      framePoints.push(...mappedCorners);
    }
    if (!validScope || framePoints.length === 0) continue;

    const bounds = boundsFromPoints(framePoints);

    // The box's centre is the frame-space centre carried back to world; its
    // origin is the UNROTATED top-left the wire and `getRotatedCornersWorld`
    // both speak, which is the centre less half the size.
    const centre = mapAffinePoint(
      fromFrame,
      affineBoxCenter({
        ...bounds,
        rotation: 0,
        skew: 0,
      }),
    );
    if (!isFinitePoint(centre)) continue;
    const box = {
      x: centre.x - bounds.width / 2,
      y: centre.y - bounds.height / 2,
      width: bounds.width,
      height: bounds.height,
      rotation: 0,
      skew: 0,
    };
    if (!isFiniteAffineBox(box)) continue;
    out.push({ scope, box });
  }
  return out;
}

/**
 * Which scope's box a WORLD point falls inside, as an index into `scopes`, or
 * `null` when it falls inside none.
 *
 * This is what makes the selection box a GRAB SURFACE: the interior of a drawn
 * box is draggable whether or not any element is painted under the pointer, and
 * a selection that reaches into two parents advertises two such interiors. It
 * lives here rather than beside the gesture because the answer is a property of
 * the box — a box carries a rotation and a shear, so "inside" is a question only
 * its own frame can answer, and asking it anywhere else would be measuring the
 * box a second way.
 *
 * The point is carried into the box's LOCAL frame by the canonical converter and
 * tested against `(0,0)..(width,height)`, which is the same rectangle
 * `getRotatedCornersWorld` maps to the corners the chrome draws. Edges count as
 * inside; the resize handles sit on them and are hit-tested FIRST, so the
 * boundary is only ever reached where no control claimed it.
 *
 * Boxes are tested in order, so the FIRST scope containing the point wins — the
 * same front-to-back convention `hitTestHandles` walks its handles with.
 */
export function hitTestSelectionScopeBoxes(
  worldPoint: Point,
  scopes: readonly SelectionScopeBox[],
): number | null {
  for (const [index, { box }] of scopes.entries()) {
    const toBox = invertAffine(affineBoxTransform(box));
    const local = mapAffinePoint(toBox, worldPoint);
    if (
      local.x >= 0 &&
      local.x <= box.width &&
      local.y >= 0 &&
      local.y <= box.height
    ) {
      return index;
    }
  }
  return null;
}
