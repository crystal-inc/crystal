/**
 * Returns a partial transform update applying a flip across the given axis.
 *
 * In 2D, the reflection identity `flipH ∘ flipV = rotation(180°)` makes the
 * vertical flip redundant — `flipV = flipH ∘ rotation(180°)`. The data model
 * therefore carries only `flipHorizontal`; "flip vertical" is implemented as
 * `toggle flipH + rotation += 180°`. The same math drives `shadow.ts` legacy
 * doc migration (docs that persisted a separate `flipVertical` bit).
 */
export function flipTransform(
  t: { flipHorizontal: boolean; rotation: number },
  axis: 'horizontal' | 'vertical',
): { flipHorizontal: boolean; rotation: number } {
  if (axis === 'horizontal') {
    return { flipHorizontal: !t.flipHorizontal, rotation: t.rotation };
  }
  // Safe modulo — JS `%` preserves the sign of the dividend, so a raw
  // `(rotation + 180) % 360` returns negative values for negative inputs.
  // Normalize into [0, 360) so the canonical form is stable.
  return {
    flipHorizontal: !t.flipHorizontal,
    rotation: (((t.rotation + 180) % 360) + 360) % 360,
  };
}
