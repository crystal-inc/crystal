import type { TransformComponent } from '../../src/nodes/types';

/** A scope member's transform plus the id it is filed under. */
export interface MemberSpec extends TransformComponent {
  readonly id: string;
}

/**
 * THE FIXTURE THAT CAN TELL THE TWO CANDIDATE BOXES APART.
 *
 * Every frozen audit value has rotation 0, and at orientation 0 the scope frame
 * IS the parent frame — so the goldens alone cannot see the difference between
 * the centre of the parent-space AABB and the centre of the box measured in the
 * members' shared frame. This pair exists to make that difference visible, and
 * two of its choices are load-bearing:
 *
 * ASYMMETRIC. A layout symmetric about its own centre puts both centres on the
 * same point at every orientation, so a symmetric fixture passes whichever
 * pivot the code uses. A 100×100 square next to a 20×300 bar is lopsided along
 * the scope's own Y axis, which is where the two answers separate.
 *
 * 30°, NOT 45°. At 45° the frame turned by −45° and the frame turned by +45°
 * differ by a quarter turn, which maps an axis-aligned union onto another
 * axis-aligned union — so measuring in the WRONG-SIGNED frame lands on exactly
 * the same point and the sign mistake is invisible. At 30° the two disagree.
 */
export const ORIENTED_PAIR_ORIENTATION = 30;

// The 45° trap, ENFORCED rather than described. A multiple of 45 (0 included)
// makes the wrongly-signed frame land on the right answer, so retuning this
// angle to one would silently turn every consumer's discriminating case into a
// vacuous one. Guarded at module level, not in one spec, because the property
// belongs to the fixture and every file that imports it depends on it.
if (ORIENTED_PAIR_ORIENTATION % 45 === 0) {
  throw new Error(
    `ORIENTED_PAIR_ORIENTATION must not be a multiple of 45°, got ${ORIENTED_PAIR_ORIENTATION}: ` +
      'at those angles a frame-sign error is invisible.',
  );
}

export const ORIENTED_PAIR: readonly MemberSpec[] = [
  { id: 'a', x: 0, y: 0, width: 100, height: 100, rotation: ORIENTED_PAIR_ORIENTATION },
  { id: 'b', x: 100, y: 0, width: 20, height: 300, rotation: ORIENTED_PAIR_ORIENTATION },
];

/**
 * The centre of the box measured in the members' SHARED FRAME — where a resize
 * anchors, and NOT where a rotation pivots.
 *
 * Hand-derived so the expectation does not restate the implementation's own
 * route. In the scope frame — parent space turned by −30° — both members are
 * axis aligned, so their union is read straight off their mapped centres and
 * their own half-sizes:
 *
 *     A centre (50, 50)   → R(−30)·(50, 50)   = (68.301270, 18.301270),  half (50, 50)
 *     B centre (110, 150) → R(−30)·(110, 150) = (170.262794, 74.903811), half (10, 150)
 *
 *     union x ∈ [18.301270, 180.262794] → centre 99.282032
 *     union y ∈ [−75.096189, 224.903811] → centre 74.903811
 *
 * Mapping that centre back with R(+30) gives the point below.
 *
 * THIS WAS THE ROTATION PIVOT AND IS NOT ANY MORE. A later measurement of the
 * reference tool (see `__goldens__/scopeTransforms.ts`) showed the selection box
 * stays axis-aligned even when every member shares a rotation, so the rotation
 * pivot is {@link ORIENTED_PAIR_AABB_CENTRE}. `resizeScope` still anchors here,
 * which is why the constant survives — the two gestures now measure different
 * boxes, and this fixture is what makes that visible.
 */
export const ORIENTED_PAIR_FRAME_CENTRE = { x: 48.528857, y: 114.509619 } as const;

/**
 * The whole union box in the SCOPE frame, read off the same derivation as
 * {@link ORIENTED_PAIR_FRAME_CENTRE} above — the box whose edges carry the
 * handles a RESIZE drags. Not the box the selection chrome draws, and not the
 * one a rotation pivots on; both of those are the axis-aligned union below.
 *
 *     x ∈ [18.301270, 180.262794] → width  161.961524
 *     y ∈ [−75.096189, 224.903811] → height 300
 */
export const ORIENTED_PAIR_FRAME_BOX = {
  x: 18.301270,
  y: -75.096189,
  width: 161.961524,
  height: 300,
} as const;

/**
 * The pair's PARENT-SPACE AABB — the box the selection chrome draws, whatever
 * angle the members share. Hand-derived from each member's own half-extents, a
 * rotated box spanning `hw·|cos θ| + hh·|sin θ|` either side of its centre:
 *
 *     A centre  (50, 50), 100×100 at 30° → ±68.301270 on both axes
 *                                        → x ∈ [−18.301270, 118.301270]
 *                                          y ∈ [−18.301270, 118.301270]
 *     B centre (110, 150),  20×300 at 30° → ±83.660254 on x, ±134.903811 on y
 *                                        → x ∈ [ 26.339746, 193.660254]
 *                                          y ∈ [ 15.096189, 284.903811]
 *
 *     union x ∈ [−18.301270, 193.660254]  →  width  211.961524
 *     union y ∈ [−18.301270, 284.903811]  →  height 303.205081
 */
export const ORIENTED_PAIR_AABB = {
  x: -18.301270,
  y: -18.301270,
  width: 211.961524,
  height: 303.205081,
} as const;

/**
 * THE ROTATION PIVOT: the centre of that AABB — the half-sums of the two spans
 * above, carried to their full precision so an assertion can be made to six
 * places without the constant's own rounding eating the tolerance.
 *
 *     x = (−18.301270 + 193.660254) / 2 = 87.679492
 *     y = (−18.301270 + 284.903811) / 2 = 133.3012705
 *
 * It sits ~43 units from {@link ORIENTED_PAIR_FRAME_CENTRE}, the centre of the
 * box measured in the members' own frame, so nothing here passes by accident in
 * either direction.
 */
export const ORIENTED_PAIR_AABB_CENTRE = { x: 87.679492, y: 133.3012705 } as const;

/**
 * The midpoint of the parent-space AABB's WEST edge — the point an
 * orientation-blind resize would hold still when the east handle is dragged.
 * The oriented answer moves it, which is what tells the two apart.
 */
export const ORIENTED_PAIR_AABB_WEST_MID = { x: -18.301270, y: 133.3012705 } as const;
