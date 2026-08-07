/**
 * The mirror axis a flip is applied across. Distinct from `AlignAxis` /
 * distribute-axis (those describe direction of movement); here `'horizontal'`
 * means "flip across the vertical centerline" (i.e. mirror left↔right) and
 * `'vertical'` means "flip across the horizontal centerline" (mirror top↔bottom).
 */
export type FlipAxis = 'horizontal' | 'vertical';

/**
 * Returns a partial transform update applying a flip across the given axis.
 *
 * The data model carries only `flipHorizontal` (vertical flip is derivable
 * from horizontal flip + rotation), and the renderer composes the visual as
 * `scale → rotate`, matching the renderer transform convention. For "click flip H makes the shape look
 * like a mirror of itself" (standard design-tool behavior), the stored rotation has to be
 * NEGATED — not passed through — because `reflectX ∘ rotate(θ) = rotate(-θ) ∘
 * reflectX` is the canonical identity for composing a reflection with an
 * existing rotation while preserving the visual mirror semantics.
 *
 * Derivation:
 *   horizontal: new_visual = reflectX ∘ rotate(θ) ∘ shape
 *                          = rotate(-θ) ∘ reflectX ∘ shape
 *               → stored: { flipH: !flipH, rotation: -θ }
 *   vertical:   new_visual = reflectY ∘ rotate(θ) ∘ shape
 *                          = reflectX ∘ rotate(180°) ∘ rotate(θ) ∘ shape
 *                            (using reflectY = reflectX ∘ rotate(180°))
 *                          = reflectX ∘ rotate(180° + θ) ∘ shape
 *                          = rotate(-(180° + θ)) ∘ reflectX ∘ shape
 *               → stored: { flipH: !flipH, rotation: 180° - θ }
 *
 * SKEW IS NEGATED FOR THE SAME REASON THE ROTATION IS. The stored linear map is
 * really `rotateSkew(θ, k)` composed with the reflection, where `rotateSkew`
 * sends the X axis to `(cos θ, sin θ)` and the Y axis to
 * `(cos(θ + 90° − k), sin(θ + 90° − k))` — so `k` is the Y axis's lean, MEASURED
 * OFF THAT X AXIS. The step the derivation above performs — pushing the new
 * reflection through to the right of the stored one — conjugates the rotate-skew
 * factor by `reflectX`, and a reflection reverses the X axis, so the lean
 * measured against it reverses with it:
 *
 *   horizontal: reflectX ∘ rotateSkew(θ, k) ∘ reflectX = rotateSkew(-θ,       -k)
 *   vertical:   reflectY ∘ rotateSkew(θ, k) ∘ reflectX = rotateSkew(180° - θ, -k)
 *
 * The rotation half of each is exactly the identity derived above, unchanged by
 * the presence of a skew. And because negation preserves magnitude, `|-k| = |k|`:
 * a `skew` that satisfied `isPersistableSkew` on the way in still satisfies it on
 * the way out, so the result is always safe to hand to a guarded write path.
 */
export function flipTransform(
  t: { flipHorizontal: boolean; rotation: number; skew?: number },
  axis: FlipAxis,
): { flipHorizontal: boolean; rotation: number; skew: number } {
  const target = axis === 'horizontal' ? -t.rotation : 180 - t.rotation;
  // Safe modulo — JS `%` preserves the sign of the dividend, so a raw
  // `target % 360` returns negative values for negative inputs. Normalize
  // into [0, 360) so the canonical form is stable.
  return {
    flipHorizontal: !t.flipHorizontal,
    rotation: ((target % 360) + 360) % 360,
    // `0 - k` rather than `-k`: unary negation of a zero skew produces `-0`,
    // which is indistinguishable from `0` under `===` but NOT under `Object.is`
    // — enough to make an unsheared node's canonical form depend on how many
    // times it has been flipped. Subtracting from zero yields `+0`.
    skew: 0 - (t.skew ?? 0),
  };
}

/** A corner index in the engine's stored `cornerRadius` order: TL, TR, BR, BL. */
export type CornerIndex = 0 | 1 | 2 | 3;

/**
 * Horizontal-flip permutation of the corner indices: visual TL↔TR and BL↔BR.
 * Self-inverse. `[TL→TR, TR→TL, BR→BL, BL→BR]`.
 */
const FLIP_H_CORNER: readonly [CornerIndex, CornerIndex, CornerIndex, CornerIndex] = [1, 0, 3, 2];

/**
 * Map a VISUAL box-corner index (which corner of the on-screen box the user is
 * pointing at — TL/TR/BR/BL = 0/1/2/3) to the STORED `cornerRadius` index whose
 * radius actually paints at that box corner.
 *
 * The renderer paints the rounded-rect silhouette in LOCAL space under the flip
 * matrix (`scale(-1, 1)` about the box center for a horizontal flip), so a
 * horizontal flip mirrors WHICH stored radius shows at each box corner WITHOUT
 * moving the box corners themselves. So when the user grabs the corner-radius
 * handle at a flipped node's visual top-right, they must read/write the stored
 * top-LEFT radius (the one painted there). The identity when not flipped.
 *
 * Vertical flip is carried by the data model as `flipHorizontal + rotation 180°`
 * (see `flipTransform`); the 180° rotation already places the visual corners, so
 * only the horizontal-flip bit permutes the radius order — this single boolean
 * covers both axes.
 */
export function visualToStoredCorner(visual: CornerIndex, flipHorizontal: boolean): CornerIndex {
  return flipHorizontal ? FLIP_H_CORNER[visual] : visual;
}
