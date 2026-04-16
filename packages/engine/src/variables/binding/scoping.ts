import type { Variable } from '../types';
import type { BindingTarget } from './targets';

/** Returns the variable type required for a given binding target */
export function expectedTypeForTarget(target: BindingTarget): string {
  switch (target.kind) {
    case 'transform': return 'dimension';
    case 'appearance': return 'opacity';
    case 'appearance-visibility': return 'boolean';
    case 'fill': return target.field === 'paint' ? 'color' : 'opacity';
    case 'stroke':
      if (target.field === 'paint') return 'color';
      if (target.field === 'width') return 'dimension';
      return 'opacity';
    case 'effect':
      return target.field === 'color' ? 'color' : 'dimension';
    case 'cornerRadius': return 'dimension';
    case 'text':
      switch (target.field) {
        case 'content': return 'string';
        case 'fontFamily': return 'fontFamily';
        case 'fontWeight': return 'fontWeight';
        case 'textCase': return 'textCase';
        case 'textDecoration': return 'textDecoration';
        default: return 'dimension';
      }
  }
}

/** Returns the scope required for a target, or null if no scope restriction */
function requiredScopeForTarget(target: BindingTarget): string | null {
  switch (target.kind) {
    case 'transform':
      return (target.field === 'width' || target.field === 'height') ? 'WIDTH_HEIGHT' : 'SPACING';
    case 'fill': return target.field === 'paint' ? 'ALL_FILLS' : null;
    case 'stroke': return target.field === 'paint' ? 'STROKE_COLOR' : 'BORDER_WIDTH';
    case 'effect': return target.field === 'color' ? 'EFFECT_COLOR' : 'EFFECT_DIMENSION';
    case 'cornerRadius': return 'BORDER_RADIUS';
    case 'text':
      switch (target.field) {
        case 'fontSize': return 'FONT_SIZE';
        case 'lineHeight': return 'LINE_HEIGHT';
        case 'letterSpacing': return 'LETTER_SPACING';
        case 'paragraphSpacing': return 'PARAGRAPH_SPACING';
        default: return null;
      }
    default: return null;
  }
}

/** Check if a variable can be bound to a given target */
export function canBindVariable(variable: Variable, target: BindingTarget): boolean {
  const expected = expectedTypeForTarget(target);
  if (variable.type !== expected) return false;

  if (!variable.scopes || variable.scopes.length === 0) return true;

  const required = requiredScopeForTarget(target);
  if (!required) return true;
  return variable.scopes.includes(required);
}
