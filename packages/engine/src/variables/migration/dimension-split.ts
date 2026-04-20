import type { BindingTarget } from '../binding/targets';
import type { AtomicVariableType } from '../types';

export type DimensionSubtype = Extract<
  AtomicVariableType,
  | 'sizing' | 'spacing'
  | 'borderRadius' | 'borderWidth'
  | 'fontSize' | 'lineHeight' | 'letterSpacing' | 'paragraphSpacing'
>;

const SCOPE_MAP: Record<string, DimensionSubtype> = {
  FONT_SIZE: 'fontSize',
  LINE_HEIGHT: 'lineHeight',
  LETTER_SPACING: 'letterSpacing',
  PARAGRAPH_SPACING: 'paragraphSpacing',
  BORDER_RADIUS: 'borderRadius',
  BORDER_WIDTH: 'borderWidth',
  WIDTH_HEIGHT: 'sizing',
  SPACING: 'spacing',
};

export function inferFromScopes(scopes: readonly string[] | undefined): DimensionSubtype | null {
  if (!scopes) return null;
  for (const scope of scopes) {
    const subtype = SCOPE_MAP[scope];
    if (subtype) return subtype;
  }
  return null;
}

export function inferFromBinding(target: BindingTarget): DimensionSubtype | null {
  switch (target.kind) {
    case 'cornerRadius': return 'borderRadius';
    case 'stroke': return target.field === 'width' ? 'borderWidth' : null;
    case 'transform':
      return (target.field === 'width' || target.field === 'height') ? 'sizing' : 'spacing';
    case 'text':
      switch (target.field) {
        case 'fontSize': return 'fontSize';
        case 'lineHeight': return 'lineHeight';
        case 'letterSpacing': return 'letterSpacing';
        case 'paragraphSpacing': return 'paragraphSpacing';
        default: return null;
      }
    case 'effect':
      return (target.field === 'radius' || target.field === 'offsetX' || target.field === 'offsetY' || target.field === 'spread')
        ? 'spacing'
        : null;
    default: return null;
  }
}

export const DEFAULT_SUBTYPE: DimensionSubtype = 'spacing';
