import type { Affine2D, Bounds } from '../geometry';
import type { TransformComponent } from '../nodes/types';

/** A scope member together with a snapshot of its transform taken at the moment
 *  the gesture started. */
export interface ScopeMember {
  readonly id: string;
  readonly transform: TransformComponent;
}

/**
 * A member the gesture moves because a SELECTED member contains it — a
 * descendant riding along with a container the gesture scales.
 *
 * IT IS NOT A SECOND KIND OF SELECTION. The box the handles ride, the pivot a
 * rotation turns about and the orientation the snap rule reads are all measured
 * from `Scope.members` alone, so a descendant hanging outside its container
 * cannot move a handle. What a carried member changes is only WHERE its own
 * patch lands, and that is decided entirely by `containerId`.
 *
 * The engine has no scale on a container: a frame's local matrix carries its
 * position and orientation, never its size, so growing a container does NOT
 * grow what is inside it. A subtree scale therefore has to reach every
 * descendant explicitly, which is what this list is.
 */
export interface CarriedMember extends ScopeMember {
  /**
   * The member whose interior this one sits in — another entry of the same
   * scope, either a `ScopeMember` or an earlier `CarriedMember`.
   */
  readonly containerId: string;
}

/**
 * A group of selected nodes that SHARE a parent — the unit that selection
 * transforms operate on.
 *
 * Built ONCE, when the gesture starts, and immutable until it ends. That is not
 * an optimisation but a correctness requirement: every gesture measures its
 * matrix against the state the drag STARTED from and then moves the very members
 * it measured. Re-reading them mid-drag would feed the result back into its own
 * input — the pivot a rotation turns about, the anchor a resize holds still and
 * the extent it divides by would each chase the members they are moving, so one
 * pointer position would give a different answer on every frame.
 *
 * Everything is expressed in the PARENT'S LOCAL space — the only space in which
 * the scope's transform is well defined.
 */
export interface Scope {
  /** The shared parent. `null` = the page root; `parentWorld` is then the
   *  identity. */
  readonly parentId: string | null;
  readonly members: readonly ScopeMember[];
  /**
   * Descendants of the members that ride along with them, ORDERED PARENTS
   * FIRST so each one's frame is known by the time it is placed. Empty unless a
   * caller asked for them — `carrySubtrees` is the only thing that fills this
   * in, and the only place the "does this type carry its subtree?" rule is
   * read.
   *
   * Kept apart from `members` because the two answer different questions: these
   * are moved BY the gesture, while `members` is also what the gesture is
   * MEASURED against.
   */
  readonly carried: readonly CarriedMember[];
  /** The parent's affine in world space — the bridge between scope space and
   *  world space. */
  readonly parentWorld: Affine2D;
  /** Union of the members' boxes, in parent space. */
  readonly bounds: Bounds;
  /** The members' shared rotation, or 0 when they differ. Input to the snap
   *  rule. */
  readonly orientation: number;
}

/**
 * A scope and the matrix that moves it — what a gesture has to say, and the only
 * thing it has to say.
 *
 * It is the module's unit of work between "a gesture has decided" and "the nodes
 * have been written": {@link snapResizeCorrection} measures a correction from a
 * whole selection's placements, and {@link applySelectionTransform} turns them
 * into patches. Keeping the pair a VALUE is what lets a stage sit between those
 * two — a correction has to see every scope's matrix before any of them has been
 * composed onto a member, which a gesture that built its matrices inside the
 * applier could never offer.
 */
export interface ScopePlacement {
  readonly scope: Scope;
  /** The gesture's matrix for this scope, in the scope's parent space. */
  readonly matrix: Affine2D;
}

/**
 * The one frame a scope's selection chrome publishes for a resize gesture.
 *
 * `boxToParent` carries the box-local rectangle into the scope's parent space,
 * so the engine can scale in the same frame whose edges the renderer drew
 * without measuring the scope members a second time.
 */
export interface ScopeSelectionBox {
  readonly width: number;
  readonly height: number;
  /** Maps box-local `(0,0)..(width,height)` into the scope parent's space. */
  readonly boxToParent: Affine2D;
}

export interface SelectionBehavior {
  /** How a selection splits into independently transformed scopes.
   *  SOURCE: audit of a reference design tool, 2026-08-07, probe R5. MEASURED. */
  readonly scopeBy: 'common-parent' | 'element';

  /** Rotation snapping step under Shift, in degrees.
   *  SOURCE: probes R3 / R3b / R3c. MEASURED. */
  readonly rotationSnapDegrees: number;

  /** Tolerance for treating two members' rotations as "the same", in degrees.
   *  Rotations come out of floating-point maths — two identically rotated
   *  elements can differ by 1e-13. This is NOT a measured value, it is a
   *  numeric threshold. */
  readonly orientationEpsilonDeg: number;

  /** Does a marquee catch an element it merely intersects, or only one it fully
   *  contains?
   *  UNMEASURED — waiting on probe Z1. Not read in phase 2; the field exists so
   *  that pinning it down later does not change the shape of the config. */
  readonly marqueeHit: 'intersect' | 'contain';
}
