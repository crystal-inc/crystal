import type { VariableType } from '../types';
import { parseUnitValue } from '../resolution/units';
import { cssToRgba } from '@repo/paint';
import type { RGBA } from '@repo/paint';

export type ParsedLiteral =
  | { type: 'dimension'; value: number; unit: 'px' | 'rem' | 'em' | '%' | null }
  | { type: 'color'; rgba: RGBA }
  | { type: 'string'; value: string }
  | { type: 'boolean'; value: boolean }
  | { type: 'fontWeight'; value: number };

const FONT_WEIGHT_KEYWORDS: Record<string, number> = {
  thin: 100, hairline: 100,
  extralight: 200, ultralight: 200,
  light: 300,
  normal: 400, regular: 400,
  medium: 500,
  semibold: 600, demibold: 600,
  bold: 700,
  extrabold: 800, ultrabold: 800,
  black: 900, heavy: 900,
};

const DIMENSION_TYPES = new Set<VariableType>([
  'dimension', 'sizing', 'spacing',
  'borderRadius', 'borderWidth',
  'fontSize', 'lineHeight', 'letterSpacing',
  'paragraphSpacing', 'paragraphIndent',
  'opacity', 'number',
]);

export function parseLiteral(source: string, type: VariableType): ParsedLiteral | null {
  if (DIMENSION_TYPES.has(type)) {
    const u = parseUnitValue(source);
    if (!u) return null;
    return { type: 'dimension', value: u.value, unit: u.unit };
  }

  if (type === 'color') {
    const rgba = cssToRgba(source);
    if (!rgba) return null;
    return { type: 'color', rgba };
  }

  if (type === 'boolean') {
    const lower = source.toLowerCase();
    if (lower === 'true') return { type: 'boolean', value: true };
    if (lower === 'false') return { type: 'boolean', value: false };
    return null;
  }

  if (type === 'fontWeight') {
    const lower = source.toLowerCase();
    if (FONT_WEIGHT_KEYWORDS[lower] !== undefined) {
      return { type: 'fontWeight', value: FONT_WEIGHT_KEYWORDS[lower]! };
    }
    const n = Number(source);
    if (Number.isFinite(n)) return { type: 'fontWeight', value: n };
    return null;
  }

  // string-like types (asset, other, fontFamily, textCase, textDecoration, string, ...)
  return { type: 'string', value: source };
}
