import type { AngularGradientPaint, LinearGradientPaint } from './types/paint';

/** The gradient kinds whose direction is an angle. */
export type AngledGradientType =
  LinearGradientPaint['type'] | AngularGradientPaint['type'];

const TURN = 360;

/**
 * Model linear angles run from "to right" (0), clockwise; CSS degrees run
 * from "to top" (0), clockwise. CSS is a quarter turn ahead.
 */
const LINEAR_CSS_OFFSET = 90;

/**
 * An angle is exact to a billionth of a degree. Shifting by a quarter turn
 * adds float noise (`0.1 + 90 - 90` is `0.09999999999999432`); snapping it
 * keeps a number written as decimal text the same number both ways.
 */
const DECIMALS = 9;

function turnDegrees(degrees: number): number {
  let r = degrees % TURN;
  if (r < 0) r += TURN;
  r = Number(r.toFixed(DECIMALS));
  return r === 0 || r === TURN ? 0 : r;
}

/**
 * The angle a designer reads in the inspector, in CSS degrees: 0 toward the
 * top, clockwise, so 90 is to the right and 180 to the bottom. In [0, 360).
 *
 * - Linear: `linear-gradient(<n>deg)`, the model angle plus 90.
 * - Angular: `conic-gradient(from <n>deg)`, which is the model angle itself:
 *   both start the sweep at 12 o'clock at 0 and turn clockwise.
 */
export function cssDegreesFromModelAngle(
  type: AngledGradientType,
  angle: number,
): number {
  return turnDegrees(
    type === 'linear-gradient' ? angle + LINEAR_CSS_OFFSET : angle,
  );
}

/** The stored model angle for CSS degrees; the inverse of {@link cssDegreesFromModelAngle}. */
export function modelAngleFromCssDegrees(
  type: AngledGradientType,
  degrees: number,
): number {
  return turnDegrees(
    type === 'linear-gradient' ? degrees - LINEAR_CSS_OFFSET : degrees,
  );
}
