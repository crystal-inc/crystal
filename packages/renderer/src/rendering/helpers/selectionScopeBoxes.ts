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
  decomposeAffine,
  invertAffine,
  isFiniteAffine,
  isFiniteAffineBox,
  isFinitePoint,
  mapAffinePoint,
  type Affine2D,
  type Point,
  type WorldTransformCache,
} from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import { isSingleElementSelection, resolveScopes, type Scope } from '@repo/engine/selection';
import type { PresenceProvider } from '../../core/PresenceProvider';
import {
  createEffectiveTransformFrame,
  getEffectiveWorldCorners,
  getEffectiveWorldTransform,
} from '../../core/effectiveTransform';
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
  const transformFrame = createEffectiveTransformFrame(
    presence.getLocalPresence(),
  );

  type WorldCorners = readonly [Point, Point, Point, Point];
  const cornerCache = new Map<string, WorldCorners | null>();
  const readCorners = (nodeId: string): WorldCorners | null => {
    const cached = cornerCache.get(nodeId);
    if (cached !== undefined || cornerCache.has(nodeId)) return cached ?? null;
    const corners = getEffectiveWorldCorners(
      graph,
      worldTransformCache,
      presence,
      nodeId,
      transformFrame,
    );
    cornerCache.set(nodeId, corners);
    return corners;
  };

  // A lone element's live corners own the frame as well as its extent. Reading
  // the frame from the legacy projected WorldTransform would discard the axis
  // stretch that nested skew composition can introduce. Decomposing the two
  // corner edges preserves their exact world orientation; the lengths are then
  // recovered as the bounds in that frame below.
  let rotationDeg = 0;
  let skewDeg = 0;
  if (isSingleElementSelection(scopes)) {
    const onlyId = scopes[0]!.members[0]!.id;
    const corners = readCorners(onlyId);
    if (!corners || !corners.every(isFinitePoint)) return [];
    const [nw, ne, , sw] = corners;
    let a = ne.x - nw.x;
    let b = ne.y - nw.y;
    let c = sw.x - nw.x;
    let d = sw.y - nw.y;
    const xDegenerate = a === 0 && b === 0;
    const yDegenerate = c === 0 && d === 0;
    if (xDegenerate && yDegenerate) {
      // A point has no observable axes. Retain the compatibility projection so
      // the existing finite/overflow publication policy stays unchanged.
      const world = getEffectiveWorldTransform(
        graph,
        worldTransformCache,
        presence,
        onlyId,
        transformFrame,
      );
      rotationDeg = world.rotation;
      skewDeg = world.skew;
    } else {
      if (xDegenerate) {
        // A zero-width box still has a meaningful Y direction. Add its
        // perpendicular solely to let the canonical decomposition read it.
        a = d;
        b = -c;
      } else if (yDegenerate) {
        // Symmetric zero-height case.
        c = -b;
        d = a;
      }
      const orientation = { a, b, c, d, tx: 0, ty: 0 };
      if (!isFiniteAffine(orientation)) return [];
      const decomposed = decomposeAffine(orientation);
      rotationDeg = decomposed.rotation;
      skewDeg = decomposed.skew;
    }
  }

  const frame = {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    rotation: rotationDeg,
    skew: skewDeg,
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
    const centre = mapAffinePoint(fromFrame, affineBoxCenter({
      ...bounds,
      rotation: 0,
      skew: 0,
    }));
    if (!isFinitePoint(centre)) continue;
    const box = {
      x: centre.x - bounds.width / 2,
      y: centre.y - bounds.height / 2,
      width: bounds.width,
      height: bounds.height,
      rotation: rotationDeg,
      skew: skewDeg,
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
