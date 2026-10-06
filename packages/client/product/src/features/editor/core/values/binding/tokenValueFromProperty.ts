import { BLACK, rgbaToHex, rgbaToHex8, type Effect, type Paint, type RGBA } from '@repo/paint';
import type { LetterSpacingValue, LineHeightValue } from '@repo/engine/nodes';
import {
  expectedTypeForTarget,
  formatNumberLiteral,
  type BindingTarget,
  type TokenType,
  type TokenValue,
} from '@repo/engine/tokens';
import { compatibleTokenTypesForTarget } from '../autocomplete/filterTokens';
import { MIXED, type WithMixed } from '../../utils/mixed';

/**
 * The Token type "Create token from value" makes for a field: the field's own
 * type when the Property accepts it, else the first type it accepts.
 */
export function createTokenTypeForTarget(target: BindingTarget): TokenType | null {
  const compatible = compatibleTokenTypesForTarget(target);
  const expected = expectedTypeForTarget(target);
  return compatible.find((type) => type === expected) ?? compatible[0] ?? null;
}

/** A numeric field's value as a Token value; a `%` field stays a percentage. */
export function numberTokenValue(
  type: TokenType,
  value: number,
  suffix?: string,
): TokenValue {
  const literal = formatNumberLiteral(value);
  return { type, source: suffix === '%' ? `${literal}%` : literal } as TokenValue;
}

function hexOf(color: RGBA): string {
  return color.a >= 1 ? rgbaToHex(color) : rgbaToHex8(color);
}

/** A solid paint's colour; anything else is not one colour and offers nothing. */
export function colorTokenValue(paint: Paint): TokenValue | null {
  return paint.type === 'solid' ? { type: 'color', source: hexOf(paint.color) } : null;
}

function taggedLengthSource(
  value: WithMixed<LineHeightValue | LetterSpacingValue>,
): string | null {
  if (value === MIXED || value.unit === 'auto') return null;
  const literal = formatNumberLiteral(value.value);
  return value.unit === 'percent' ? `${literal}%` : literal;
}

/** A line height / letter spacing mark as a Token value, keeping its unit. */
export function taggedLengthTokenValue(
  type: TokenType | null,
  value: WithMixed<LineHeightValue | LetterSpacingValue>,
): TokenValue | null {
  const source = taggedLengthSource(value);
  return type === null || source === null ? null : ({ type, source } as TokenValue);
}

export interface TypographyFieldValues {
  readonly fontFamily: WithMixed<string>;
  readonly fontSize: WithMixed<number>;
  readonly fontWeight: WithMixed<number | string>;
  readonly lineHeight: WithMixed<LineHeightValue>;
  readonly letterSpacing: WithMixed<LetterSpacingValue>;
}

/** The text's style as a Typography value; mixed parts and `auto` are left out. */
export function typographyTokenValue(fields: TypographyFieldValues): TokenValue {
  const parts: Record<string, string> = {};
  if (fields.fontFamily !== MIXED) parts.fontFamily = fields.fontFamily;
  if (fields.fontSize !== MIXED) parts.fontSize = formatNumberLiteral(fields.fontSize);
  if (fields.fontWeight !== MIXED) parts.fontWeight = String(fields.fontWeight);
  const lineHeight = taggedLengthSource(fields.lineHeight);
  if (lineHeight !== null) parts.lineHeight = lineHeight;
  const letterSpacing = taggedLengthSource(fields.letterSpacing);
  if (letterSpacing !== null) parts.letterSpacing = letterSpacing;
  return { type: 'typography', parts } as TokenValue;
}

/** Every drop / inner shadow as a Shadow value — one part, or a list of them. */
export function shadowTokenValue(effects: readonly Effect[]): TokenValue | null {
  const parts = effects.flatMap((effect) =>
    effect.type === 'dropShadow' || effect.type === 'innerShadow'
      ? [
          {
            type: effect.type,
            color: rgbaToHex8(effect.color ?? BLACK),
            x: formatNumberLiteral(effect.offset?.x ?? 0),
            y: formatNumberLiteral(effect.offset?.y ?? 0),
            blur: formatNumberLiteral(effect.radius),
            spread: formatNumberLiteral(effect.spread ?? 0),
          },
        ]
      : [],
  );
  if (parts.length === 0) return null;
  return { type: 'shadow', parts: parts.length === 1 ? parts[0] : parts } as TokenValue;
}

export type StrokeLineStyle = 'solid' | 'dashed' | 'dotted';

/** One stroke as a Stroke value; a paint that is not one colour offers nothing. */
export function strokeTokenValue(input: {
  readonly paint: Paint;
  readonly width: number;
  readonly style: StrokeLineStyle;
}): TokenValue | null {
  if (input.paint.type !== 'solid') return null;
  return {
    type: 'stroke',
    parts: {
      color: rgbaToHex8(input.paint.color),
      width: formatNumberLiteral(input.width),
      style: input.style,
    },
  } as TokenValue;
}
