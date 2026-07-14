import type { ConstraintValue } from '@repo/engine/nodes';

/**
 * Which edges of the constraints pin widget read as "active" for a given
 * horizontal / vertical `ConstraintValue`. The SINGLE source of truth shared by
 * the interactive big widget (`ConstraintsSection`) and the live mini glyph in
 * the Position-header toggle (`ConstraintsMiniIcon`), so the two can never
 * disagree about what the current constraints look like.
 *
 * `stretch` pins BOTH edges of its axis; `min`/`max` pin one; `center` lights
 * the center dot; `scale` pins neither edge (matches the big widget — scale is
 * carried by the dropdown, not the pin).
 */
export interface ConstraintEdgeStates {
  startH: boolean;
  endH: boolean;
  startV: boolean;
  endV: boolean;
  center: boolean;
}

export function constraintEdgeStates(
  h: ConstraintValue | undefined,
  v: ConstraintValue | undefined,
): ConstraintEdgeStates {
  return {
    startH: h === 'min' || h === 'stretch',
    endH: h === 'max' || h === 'stretch',
    startV: v === 'min' || v === 'stretch',
    endV: v === 'max' || v === 'stretch',
    center: h === 'center' || v === 'center',
  };
}
