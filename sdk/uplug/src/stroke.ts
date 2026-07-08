import { type Hex, InvalidPaintError, isValidHex } from './paint';

/** How a dashed stroke's dash ends (and, absent dashes, the line ends) are drawn. */
export type StrokeCap = 'butt' | 'round' | 'square';

export interface Stroke {
  color: Hex;
  width: number;
  align?: 'inside' | 'outside' | 'center';
  opacity?: number;
  /**
   * Dash interval pattern (on, off, on, …) in stroke-width-independent units.
   * Absent / empty = a solid stroke. `dashCap` shapes each dash's ends;
   * `dashPhase` offsets the pattern's start. Carried faithfully by glaze; the
   * angle+matrix host passes the array + cap through; the preset host snaps to
   * its nearest style and reports the loss (never silent).
   */
  dashPattern?: number[];
  dashCap?: StrokeCap;
  dashPhase?: number;
}
export function stroke(o: Stroke): Stroke {
  if (!isValidHex(o.color)) throw new InvalidPaintError(`invalid hex color: "${o.color}"`);
  return o;
}
