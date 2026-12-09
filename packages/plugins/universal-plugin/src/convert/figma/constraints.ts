/// <reference types="@figma/plugin-typings" />
import type { ConstraintValue } from '../../constraints';
import { Unavailable } from '../../errors';

/**
 * Figma ⇄ neutral constraint value maps. Figma's `ConstraintType`
 * (`MIN|CENTER|MAX|STRETCH|SCALE`) is the SAME 5-value model as the neutral one,
 * so both directions are a total 1:1 rename — no degrade. An unrecognised enum
 * (a Figma addition we haven't modelled) throws `Unavailable`, never silent.
 */
const FIGMA_TO_NEUTRAL: Record<ConstraintType, ConstraintValue> = {
  MIN: 'min',
  MAX: 'max',
  CENTER: 'center',
  STRETCH: 'stretch',
  SCALE: 'scale',
};

const NEUTRAL_TO_FIGMA: Record<ConstraintValue, ConstraintType> = {
  min: 'MIN',
  max: 'MAX',
  center: 'CENTER',
  stretch: 'STRETCH',
  scale: 'SCALE',
};

export function figmaConstraintToNeutral(v: ConstraintType): ConstraintValue {
  const out = FIGMA_TO_NEUTRAL[v];
  if (out === undefined) {
    throw new Unavailable(
      'node.constraints',
      'figma',
      `unknown figma constraint value: ${JSON.stringify(v)}`,
    );
  }
  return out;
}

export function neutralConstraintToFigma(v: ConstraintValue): ConstraintType {
  return NEUTRAL_TO_FIGMA[v];
}
