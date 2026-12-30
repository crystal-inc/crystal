// A corner radius the way both sides state it: one number while all four
// corners are the same circle, `"tl tr br bl"` while they are circles, and
// nothing for what a design cannot state (an ellipse).

import type { PaintValue } from './frame';

export function radiusOf(value: unknown): PaintValue | undefined {
  if (typeof value === 'number') return value;
  const corners = Array.isArray(value) ? value.join(' ') : value;
  if (typeof corners !== 'string') return undefined;
  if (!/^\d+(?:\.\d+)?(?: \d+(?:\.\d+)?){3}$/.test(corners)) return undefined;
  const [first, ...rest] = corners.split(' ').map(Number);
  return rest.every((r) => r === first) ? first : corners;
}

/** The radius as an attribute of a design's layer. */
export const radiusAttr = (radius: PaintValue): number | number[] =>
  typeof radius === 'number' ? radius : radius.split(' ').map(Number);
