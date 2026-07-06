import { type Hex, InvalidPaintError, isValidHex } from './paint';
export interface Stroke { color: Hex; width: number; align?: 'inside' | 'outside' | 'center'; opacity?: number }
export function stroke(o: Stroke): Stroke {
  if (!isValidHex(o.color)) throw new InvalidPaintError(`invalid hex color: "${o.color}"`);
  return o;
}
