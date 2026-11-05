import type { TypographyParts, StrokeParts } from '../types';
import type { TokenSourceGrammar } from './literalParsers';

export const TYPOGRAPHY_PART_TYPES = {
  fontFamily: 'fontFamily',
  fontSize: 'fontSize',
  fontWeight: 'fontWeight',
  lineHeight: 'lineHeight',
  letterSpacing: 'letterSpacing',
  paragraphSpacing: 'dimension',
  paragraphIndent: 'dimension',
  textCase: 'textCase',
  textDecoration: 'textDecoration',
} as const satisfies Record<keyof TypographyParts, TokenSourceGrammar>;

export const STROKE_PART_TYPES = {
  color: 'color',
  width: 'strokeWidth',
  style: 'keyword',
} as const satisfies Record<keyof StrokeParts, TokenSourceGrammar>;

export const EFFECT_PART_TYPES = {
  color: 'color',
  x: 'dimension',
  y: 'dimension',
  radius: 'dimension',
  spread: 'dimension',
} as const satisfies Record<string, TokenSourceGrammar>;
