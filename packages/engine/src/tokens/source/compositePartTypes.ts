import type { TypographyParts, StrokeParts, ShadowPart } from '../types';
import type { TokenSourceGrammar } from './literalParsers';

export const TYPOGRAPHY_PART_TYPES = {
  fontFamily: 'fontFamily',
  fontSize: 'fontSize',
  fontWeight: 'fontWeight',
  lineHeight: 'dimension',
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

export const BOX_SHADOW_PART_TYPES = {
  color: 'color',
  x: 'dimension',
  y: 'dimension',
  blur: 'dimension',
  spread: 'dimension',
  blendMode: 'keyword',
} as const satisfies Record<keyof Omit<ShadowPart, 'type'>, TokenSourceGrammar>;
