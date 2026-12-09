import { type Hex, InvalidPaintError, isValidHex } from './paint';

/** How a dashed stroke's dash ends (and, absent dashes, the line ends) are drawn. */
export type StrokeCap = 'butt' | 'round' | 'square';

/**
 * Independent stroke widths per rectangular edge (a per-side border), in the
 * canonical `top / right / bottom / left` order. Self-contained by design — the
 * SDK is dependency-free, so this mirrors `@repo/shared`'s `SideValues<number>`
 * by STRUCTURE only, never by import.
 */
export type StrokeSideWidths = {
  top: number;
  right: number;
  bottom: number;
  left: number;
};

const STROKE_SIDES = ['top', 'right', 'bottom', 'left'] as const;

export interface Stroke {
  color: Hex;
  /**
   * The uniform / effective stroke width. Always present; when {@link perSideWidth}
   * overrides it, this stays the effective scalar (a host that can't hold per-side
   * widths collapses to `width` — or the max side — with a loud degrade).
   */
  width: number;
  align?: 'inside' | 'outside' | 'center';
  opacity?: number;
  /**
   * Rect-only per-side width override (independent top/right/bottom/left). Absent =
   * a uniform stroke of {@link width}. Carried faithfully by crystal (native per-side
   * stroke weight) and figma (`strokeTop/Right/Bottom/LeftWeight`); penpot has ONE
   * `strokeWidth`, so a genuinely per-side stroke collapses to the max side and
   * reports a `perSideStrokeWidth` degrade (never a silent collapse). An all-equal
   * `perSideWidth` is effectively uniform and reads back as a scalar `width`.
   */
  perSideWidth?: StrokeSideWidths;
  /**
   * Dash interval pattern (on, off, on, …) in stroke-width-independent units.
   * Absent / empty = a solid stroke. `dashCap` shapes each dash's ends;
   * `dashPhase` offsets the pattern's start. Carried faithfully by crystal; the
   * angle+matrix host passes the array + cap through; the preset host snaps to
   * its nearest style and reports the loss (never silent).
   */
  dashPattern?: number[];
  dashCap?: StrokeCap;
  dashPhase?: number;
}
export function stroke(o: Stroke): Stroke {
  if (!isValidHex(o.color))
    throw new InvalidPaintError(`invalid hex color: "${o.color}"`);
  if (o.perSideWidth !== undefined) {
    for (const side of STROKE_SIDES) {
      const value = o.perSideWidth[side];
      if (!Number.isFinite(value) || value < 0) {
        throw new InvalidPaintError(
          `stroke perSideWidth.${side} must be a finite number >= 0, got ${value}`,
        );
      }
    }
  }
  return o;
}
