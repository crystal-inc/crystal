/// <reference types="@figma/plugin-typings" />
import type { ConstraintValue } from '../../constraints';
import { Unavailable } from '../../errors';
import { FIGMA_CONSTRAINTS, readFigmaConstraint } from '../../vocabulary/figma';

/**
 * The figma constraint ADAPTER. The decision — which figma enum means which
 * constraint — lives in `vocabulary/figma`, shared with Crystal's `.fig` importer.
 *
 * Figma's `ConstraintType` (`MIN|CENTER|MAX|STRETCH|SCALE`) is the SAME five-value
 * model as the neutral one, so both directions are a total 1:1 rename with no
 * degrade. An unrecognised enum — a figma addition the table has not modelled —
 * throws `Unavailable`, never silent.
 */

export function figmaConstraintToNeutral(v: ConstraintType): ConstraintValue {
  const out = readFigmaConstraint(v);
  if (out === undefined) {
    throw new Unavailable('node.constraints', 'figma', `unknown figma constraint value: ${JSON.stringify(v)}`);
  }
  return out;
}

export function neutralConstraintToFigma(v: ConstraintValue): ConstraintType {
  return FIGMA_CONSTRAINTS[v].figma;
}
