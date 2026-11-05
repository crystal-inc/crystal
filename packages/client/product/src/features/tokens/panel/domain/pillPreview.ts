/**
 * What a Token pill shows beside its name, per Token type. Total over
 * `TokenType` through `PILL_FAMILY`: a new registry type fails to compile until
 * it says how it previews.
 */
import { isRGBA, rgbaToCss, EFFECT_TYPES, type EffectType } from '@repo/paint';
import type {
  ResolutionResult,
  ResolvedEffectValue,
  ResolvedStrokeValue,
  ResolvedTypographyValue,
  ResolvedValue,
  TokenType,
} from '@repo/engine/tokens';

export type PillPreview =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'unresolved';
      /**
       * The type previews with a colour dot, so the pill keeps the dot's slot
       * as a hollow ring: it says "a colour goes here" without inventing one.
       */
      readonly swatch: boolean;
    }
  | { readonly kind: 'swatch'; readonly color: string }
  | { readonly kind: 'value'; readonly text: string }
  | {
      readonly kind: 'radius';
      readonly radiusPx: number;
      readonly text: string;
    }
  | {
      readonly kind: 'typography';
      readonly fontWeight: number | string;
      readonly text: string;
    }
  | {
      readonly kind: 'effect';
      readonly effectType: EffectType;
      readonly text: string;
    }
  | { readonly kind: 'stroke'; readonly color: string; readonly text: string };

/** Half the 24px pill height: a larger radius would stop reading as a radius. */
export const PILL_MAX_RADIUS_PX = 12;
const SHORT_TEXT_MAX = 12;

type PillFamily =
  | 'swatch'
  | 'number'
  | 'radius'
  | 'typography'
  | 'effect'
  | 'stroke'
  | 'text';

const PILL_FAMILY: Record<TokenType, PillFamily> = {
  color: 'swatch',
  number: 'number',
  dimension: 'number',
  opacity: 'number',
  sizing: 'number',
  spacing: 'number',
  borderRadius: 'radius',
  strokeWidth: 'number',
  fontSize: 'number',
  lineHeight: 'number',
  letterSpacing: 'number',
  fontFamily: 'text',
  fontWeight: 'number',
  textCase: 'text',
  textDecoration: 'text',
  boolean: 'text',
  typography: 'typography',
  effect: 'effect',
  stroke: 'stroke',
};

export function formatPillNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function shorten(text: string): string {
  return text.length > SHORT_TEXT_MAX
    ? `${text.slice(0, SHORT_TEXT_MAX - 1)}…`
    : text;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
function isTypography(value: unknown): value is ResolvedTypographyValue {
  return isObject(value) && 'fontSize' in value && 'fontWeight' in value;
}
function isEffect(value: unknown): value is ResolvedEffectValue {
  return (
    isObject(value) &&
    typeof value.radius === 'number' &&
    EFFECT_TYPES.some((type) => type === value.type)
  );
}
function isStroke(value: unknown): value is ResolvedStrokeValue {
  return isObject(value) && 'width' in value && 'style' in value;
}

export function pillPreview(
  type: TokenType,
  result: ResolutionResult<ResolvedValue>,
): PillPreview {
  const family = PILL_FAMILY[type];
  const unresolved: PillPreview = {
    kind: 'unresolved',
    swatch: family === 'swatch' || family === 'stroke',
  };
  if (result.kind !== 'Resolved') return unresolved;
  const value = result.value;
  switch (family) {
    case 'swatch':
      return isRGBA(value)
        ? { kind: 'swatch', color: rgbaToCss(value) }
        : unresolved;
    case 'number':
      if (typeof value === 'number')
        return { kind: 'value', text: formatPillNumber(value) };
      if (typeof value === 'string')
        return { kind: 'value', text: shorten(value) };
      return unresolved;
    case 'radius':
      return typeof value === 'number'
        ? {
            kind: 'radius',
            radiusPx: Math.min(Math.max(value, 0), PILL_MAX_RADIUS_PX),
            text: formatPillNumber(value),
          }
        : unresolved;
    case 'typography':
      return isTypography(value)
        ? {
            kind: 'typography',
            fontWeight: value.fontWeight,
            text: `${formatPillNumber(value.fontSize)} / ${value.fontWeight}`,
          }
        : unresolved;
    case 'effect':
      return isEffect(value)
        ? {
            kind: 'effect',
            effectType: value.type,
            text: formatPillNumber(value.radius),
          }
        : unresolved;
    case 'stroke':
      return isStroke(value)
        ? {
            kind: 'stroke',
            color: rgbaToCss(value.color),
            text: formatPillNumber(value.width),
          }
        : unresolved;
    case 'text':
      if (typeof value === 'boolean')
        return { kind: 'value', text: value ? 'true' : 'false' };
      if (typeof value === 'string')
        return { kind: 'value', text: shorten(value) };
      if (
        Array.isArray(value) &&
        value.every((part) => typeof part === 'string')
      ) {
        return { kind: 'value', text: shorten(value.join(', ')) };
      }
      return unresolved;
  }
}
