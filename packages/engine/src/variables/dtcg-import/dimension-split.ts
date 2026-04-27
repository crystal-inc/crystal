import type { AtomicVariableType } from '../types';

export type DimensionSubtype = Extract<
  AtomicVariableType,
  | 'sizing' | 'spacing'
  | 'borderRadius' | 'borderWidth'
  | 'fontSize' | 'lineHeight' | 'letterSpacing'
  | 'paragraphSpacing' | 'paragraphIndent'
>;

// Promotes a generic `dimension` import to a concrete subtype based on the
// scope tag carried in `$extensions.scopes`. Keys are the canonical scope
// strings (the same vocabulary documented in `types.ts:DimensionScope`);
// only scopes that have a 1:1 subtype counterpart are listed — scopes
// like `OPACITY`, `FONT_WEIGHT`, or `EFFECT_FLOAT` map to dedicated
// variable types instead and skip this promotion.
const SCOPE_MAP: Record<string, DimensionSubtype> = {
  FONT_SIZE: 'fontSize',
  LINE_HEIGHT: 'lineHeight',
  LETTER_SPACING: 'letterSpacing',
  PARAGRAPH_SPACING: 'paragraphSpacing',
  PARAGRAPH_INDENT: 'paragraphIndent',
  CORNER_RADIUS: 'borderRadius',
  STROKE_FLOAT: 'borderWidth',
  WIDTH_HEIGHT: 'sizing',
  GAP: 'spacing',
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
