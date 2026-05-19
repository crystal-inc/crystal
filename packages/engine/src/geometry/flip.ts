/**
 * Returns a partial transform update applying a flip across the given axis.
 *
 * The data model carries only `flipHorizontal` (vertical flip is derivable
 * from horizontal flip + rotation), and the renderer composes the visual as
 * `scale → rotate` (PixiJS standard). For "click flip H makes the shape look
 * like a mirror of itself" (Figma behavior), the stored rotation has to be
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
 * Same math drives `shadow.ts` legacy doc migration (pre-canonical docs
 * persisted a separate `flipVertical` bit).
 */
export function flipTransform(
  t: { flipHorizontal: boolean; rotation: number },
  axis: 'horizontal' | 'vertical',
): { flipHorizontal: boolean; rotation: number } {
  const target = axis === 'horizontal' ? -t.rotation : 180 - t.rotation;
  // Safe modulo — JS `%` preserves the sign of the dividend, so a raw
  // `target % 360` returns negative values for negative inputs. Normalize
  // into [0, 360) so the canonical form is stable.
  return {
    flipHorizontal: !t.flipHorizontal,
    rotation: ((target % 360) + 360) % 360,
  };
}
