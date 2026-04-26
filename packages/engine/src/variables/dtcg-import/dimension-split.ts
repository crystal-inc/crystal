import type { AtomicVariableType } from '../types';

export type DimensionSubtype = Extract<
  AtomicVariableType,
  | 'sizing' | 'spacing'
  | 'borderRadius' | 'borderWidth'
  | 'fontSize' | 'lineHeight' | 'letterSpacing'
  | 'paragraphSpacing' | 'paragraphIndent'
>;

const SCOPE_MAP: Record<string, DimensionSubtype> = {
  FONT_SIZE: 'fontSize',
  LINE_HEIGHT: 'lineHeight',
  LETTER_SPACING: 'letterSpacing',
  PARAGRAPH_SPACING: 'paragraphSpacing',
  PARAGRAPH_INDENT: 'paragraphIndent',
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

export const DEFAULT_SUBTYPE: DimensionSubtype = 'spacing';
