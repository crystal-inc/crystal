import type { Paint } from '@repo/paint';
import type { SelectionColor } from './collectSelectionColors';

/**
 * What a picked color writes to a selection color. A token gives a color whole,
 * its own transparency included: while only the opacity moves, the paint's own
 * opacity takes the change and the token stays. Any other color replaces it.
 */
export function editOfSelectionColor(
  entry: Pick<SelectionColor, 'boundPath' | 'paint'>,
  paint: Paint,
  opacity: number,
): { paint: Paint; opacity: number } {
  if (
    entry.boundPath === null ||
    entry.paint.type !== 'solid' ||
    paint.type !== 'solid'
  )
    return { paint, opacity };
  const token = entry.paint.color;
  const picked = paint.color;
  if (
    picked.r !== token.r ||
    picked.g !== token.g ||
    picked.b !== token.b ||
    token.a === 0
  )
    return { paint, opacity };
  return {
    paint: entry.paint,
    opacity: Math.min(1, (picked.a * opacity) / token.a),
  };
}
