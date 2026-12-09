/**
 * The neutral per-axis constraint model — the SUPERSET both Figma
 * (`MIN|CENTER|MAX|STRETCH|SCALE`) and Penpot
 * (`left/right/leftright/center/scale`) map to losslessly. Constraints are a
 * child-of-frame property: how a node moves/stretches when its parent resizes.
 *
 * Neutral (crystal) names: `min` (pin start), `max` (pin end), `center`
 * (offset-from-center fixed), `stretch` (both margins fixed, size grows),
 * `scale` (proportional). Default (absent) = `{ horizontal: 'min', vertical: 'min' }`.
 */
export type ConstraintValue = 'min' | 'max' | 'center' | 'stretch' | 'scale';

export interface Constraints {
  horizontal: ConstraintValue;
  vertical: ConstraintValue;
}

/** The neutral default when a node carries no explicit constraints. */
export const DEFAULT_CONSTRAINTS: Constraints = {
  horizontal: 'min',
  vertical: 'min',
};
