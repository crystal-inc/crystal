import type { ConstraintValue } from '../../constraints';
import { Unavailable } from '../../errors';

/**
 * Penpot ⇄ neutral constraint value maps. Penpot splits the two axes into
 * separate props with axis-specific edge names — horizontal
 * (`left|right|leftright|center|scale`) and vertical
 * (`top|bottom|topbottom|center|scale`). `leftright`/`topbottom` == neutral
 * `stretch`; `left`/`top` → `min`; `right`/`bottom` → `max`. Same 5-value model,
 * a total 1:1 rename per axis. Unknown enum → `Unavailable`, never silent.
 */
export type PenpotConstraintHorizontal =
  | 'left'
  | 'right'
  | 'leftright'
  | 'center'
  | 'scale';
export type PenpotConstraintVertical =
  | 'top'
  | 'bottom'
  | 'topbottom'
  | 'center'
  | 'scale';

const H_TO_NEUTRAL: Record<PenpotConstraintHorizontal, ConstraintValue> = {
  left: 'min',
  right: 'max',
  leftright: 'stretch',
  center: 'center',
  scale: 'scale',
};

const V_TO_NEUTRAL: Record<PenpotConstraintVertical, ConstraintValue> = {
  top: 'min',
  bottom: 'max',
  topbottom: 'stretch',
  center: 'center',
  scale: 'scale',
};

const NEUTRAL_TO_H: Record<ConstraintValue, PenpotConstraintHorizontal> = {
  min: 'left',
  max: 'right',
  stretch: 'leftright',
  center: 'center',
  scale: 'scale',
};

const NEUTRAL_TO_V: Record<ConstraintValue, PenpotConstraintVertical> = {
  min: 'top',
  max: 'bottom',
  stretch: 'topbottom',
  center: 'center',
  scale: 'scale',
};

export function penpotHorizontalToNeutral(
  v: PenpotConstraintHorizontal,
): ConstraintValue {
  const out = H_TO_NEUTRAL[v];
  if (out === undefined) {
    throw new Unavailable(
      'node.constraints',
      'penpot',
      `unknown penpot horizontal constraint: ${JSON.stringify(v)}`,
    );
  }
  return out;
}

export function penpotVerticalToNeutral(
  v: PenpotConstraintVertical,
): ConstraintValue {
  const out = V_TO_NEUTRAL[v];
  if (out === undefined) {
    throw new Unavailable(
      'node.constraints',
      'penpot',
      `unknown penpot vertical constraint: ${JSON.stringify(v)}`,
    );
  }
  return out;
}

export function neutralConstraintToPenpotHorizontal(
  v: ConstraintValue,
): PenpotConstraintHorizontal {
  return NEUTRAL_TO_H[v];
}

export function neutralConstraintToPenpotVertical(
  v: ConstraintValue,
): PenpotConstraintVertical {
  return NEUTRAL_TO_V[v];
}
