import type { TypographyParts, BorderParts, BoxShadowPart, VariableType } from '../types';

export const TYPOGRAPHY_PART_TYPES = {
  fontFamily: 'fontFamily',
  fontSize: 'fontSize',
  fontWeight: 'fontWeight',
  lineHeight: 'lineHeight',
  letterSpacing: 'letterSpacing',
  paragraphSpacing: 'paragraphSpacing',
  paragraphIndent: 'paragraphIndent',
  textCase: 'textCase',
  textDecoration: 'textDecoration',
} as const satisfies Record<keyof TypographyParts, VariableType>;

export const BORDER_PART_TYPES = {
  color: 'color',
  width: 'borderWidth',
  style: 'string',
} as const satisfies Record<keyof BorderParts, VariableType>;

export const BOX_SHADOW_PART_TYPES = {
  color: 'color',
  x: 'dimension',
  y: 'dimension',
  blur: 'dimension',
  spread: 'dimension',
  blendMode: 'string',
} as const satisfies Record<keyof Omit<BoxShadowPart, 'type'>, VariableType>;
