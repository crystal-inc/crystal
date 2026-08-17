import type { TypographyParts, StrokeParts, ShadowPart, TokenType } from '../types';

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
} as const satisfies Record<keyof TypographyParts, TokenType>;

export const STROKE_PART_TYPES = {
  color: 'color',
  width: 'strokeWidth',
  style: 'string',
} as const satisfies Record<keyof StrokeParts, TokenType>;

export const BOX_SHADOW_PART_TYPES = {
  color: 'color',
  x: 'dimension',
  y: 'dimension',
  blur: 'dimension',
  spread: 'dimension',
  blendMode: 'string',
} as const satisfies Record<keyof Omit<ShadowPart, 'type'>, TokenType>;
