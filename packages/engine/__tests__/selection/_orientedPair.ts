import type { TransformComponent } from '../../src/nodes/types';

/** A scope member's transform plus the id it is filed under. */
export interface MemberSpec extends TransformComponent {
  readonly id: string;
}

/**
 * THE FIXTURE THAT CAN TELL THE TWO PIVOTS APART.
 *
 * Every frozen audit value has rotation 0, and at orientation 0 the scope frame
 * IS the parent frame — so the goldens alone cannot see the difference between
 * the centre of the parent-space AABB and the centre of the oriented box the
 * user actually grabs. This pair exists to make that difference visible, and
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
 * Where the pivot must land, hand-derived so the expectation does not restate
 * the implementation's own route.
 *
 * In the scope frame — parent space turned by −30° — both members are axis
 * aligned, so their union is read straight off their mapped centres and their
 * own half-sizes:
 *
 *     A centre (50, 50)   → R(−30)·(50, 50)   = (68.301270, 18.301270),  half (50, 50)
 *     B centre (110, 150) → R(−30)·(110, 150) = (170.262794, 74.903811), half (10, 150)
 *
 *     union x ∈ [18.301270, 180.262794] → centre 99.282032
 *     union y ∈ [−75.096189, 224.903811] → centre 74.903811
 *
 * Mapping that centre back with R(+30) gives the point below.
 */
export const ORIENTED_PAIR_PIVOT = { x: 48.528857, y: 114.509619 } as const;

/**
 * The whole union box in the SCOPE frame, read off the same derivation as the
 * pivot above — the box whose edges carry the resize handles the user grabs.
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
 * The centre of the same pair's PARENT-SPACE AABB — the answer a pivot that
 * ignored `orientation` would give. It is ~43 units away from the real pivot,
 * so nothing here passes by accident.
 *
 * Parent AABB: x ∈ [−18.301270, 193.660254], y ∈ [−18.301270, 284.903811].
 */
export const ORIENTED_PAIR_AABB_CENTRE = { x: 87.679492, y: 133.301270 } as const;

/**
 * The midpoint of the parent-space AABB's WEST edge — the point an
 * orientation-blind resize would hold still when the east handle is dragged.
 * The oriented answer moves it, which is what tells the two apart.
 */
export const ORIENTED_PAIR_AABB_WEST_MID = { x: -18.301270, y: 133.301270 } as const;
