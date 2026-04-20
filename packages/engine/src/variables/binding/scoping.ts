import { isDimensionSubtype, type Variable } from '../types';
import type { BindingTarget } from './targets';

/** Returns the variable type required for a given binding target */
export function expectedTypeForTarget(target: BindingTarget): string {
  switch (target.kind) {
    case 'transform':
      return (target.field === 'width' || target.field === 'height') ? 'sizing' : 'spacing';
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
      switch (target.field) {
        case 'content': return 'string';
        case 'fontFamily': return 'fontFamily';
        case 'fontWeight': return 'fontWeight';
        case 'fontSize': return 'fontSize';
        case 'lineHeight': return 'lineHeight';
        case 'letterSpacing': return 'letterSpacing';
        case 'paragraphSpacing': return 'paragraphSpacing';
        case 'textCase': return 'textCase';
        case 'textDecoration': return 'textDecoration';
        default:
          throw new Error(`Unhandled text binding field: ${JSON.stringify(target)}`);
      }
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
