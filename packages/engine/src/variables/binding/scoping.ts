import type { Variable } from '../types';
import { isDimensionSubtype } from '../helpers';
import type { BindingTarget } from './targets';
import { EXPECTED_TYPE_FOR_TEXT_FIELD } from './textFields';

/** Returns the variable type required for a given binding target */
export function expectedTypeForTarget(target: BindingTarget): string {
  switch (target.kind) {
    case 'transform':
      if (target.field === 'rotation') return 'number';
      if (
        target.field === 'width' ||
        target.field === 'height' ||
        target.field === 'minWidth' ||
        target.field === 'maxWidth' ||
        target.field === 'minHeight' ||
        target.field === 'maxHeight'
      ) {
        return 'sizing';
      }
      return 'spacing';
    case 'appearance': return 'opacity';
    case 'appearance-visibility': return 'boolean';
    case 'fill': return target.field === 'paint' ? 'color' : 'opacity';
    case 'stroke':
      if (target.field === 'paint') return 'color';
      if (target.field === 'width') return 'borderWidth';
      return 'opacity';
    case 'effect':
      return target.field === 'color' ? 'color' : 'spacing';
    case 'cornerRadius': return 'borderRadius';
    case 'text':
      return EXPECTED_TYPE_FOR_TEXT_FIELD[target.field];
    case 'layout': return 'spacing';
    case 'borderSide':
      return target.aspect === 'color' ? 'color' : 'borderWidth';
  }
}

export function canBindVariable(variable: Variable, target: BindingTarget): boolean {
  const expected = expectedTypeForTarget(target);

  // Exact match wins.
  if (variable.type === expected) return true;

  // Legacy dimension variables bind to any dimension-subtype target until the
  // migration has re-typed them. Keeps pre-migration documents usable.
  if (variable.type === 'dimension' && isDimensionSubtype(expected)) return true;

  return false;
}
