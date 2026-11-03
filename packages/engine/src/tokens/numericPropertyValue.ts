import type { LineHeightValue, LetterSpacingValue } from '../nodes/text/schema';
import type { ParsedLiteral } from './source/literalParsers';
import type {
  NumericPropertySourceDefinition,
  NumericPropertyUnit,
} from './propertyContracts';
import { narrowNumber } from './narrowing';

export type MaterializedNumericPropertyValue =
  | number
  | LineHeightValue
  | LetterSpacingValue;
export type NumericPropertyValueIssue =
  | { readonly code: 'unsupported-unit'; readonly unit: NumericPropertyUnit }
  | {
      readonly code:
        | 'invalid-source'
        | 'missing-basis'
        | 'non-finite'
        | 'out-of-range';
    };

/** Validate the preserved unit before numeric conversion erases its meaning. */
export function materializeNumericPropertyValue(
  literal: ParsedLiteral,
  policy: NumericPropertySourceDefinition,
  baseFontSize: number,
):
  | { readonly ok: true; readonly value: MaterializedNumericPropertyValue }
  | { readonly ok: false; readonly error: NumericPropertyValueIssue } {
  if (literal.type !== 'dimension' && literal.type !== 'fontWeight')
    return { ok: false, error: { code: 'invalid-source' } };
  const unit =
    literal.type === 'fontWeight' ? 'unitless' : (literal.unit ?? 'unitless');
  if (!policy.units.includes(unit))
    return { ok: false, error: { code: 'unsupported-unit', unit } };
  if (unit === '%' && policy.percentageBasis === 'none')
    return { ok: false, error: { code: 'missing-basis' } };

  const numeric =
    literal.type === 'dimension' &&
    unit === '%' &&
    policy.percentageBasis === 'text'
      ? literal.value
      : narrowNumber(literal, baseFontSize);
  if (!Number.isFinite(numeric))
    return { ok: false, error: { code: 'non-finite' } };
  if (
    (policy.range?.min !== undefined && numeric < policy.range.min) ||
    (policy.range?.max !== undefined && numeric > policy.range.max)
  )
    return { ok: false, error: { code: 'out-of-range' } };
  if (
    literal.type === 'dimension' &&
    unit === '%' &&
    policy.percentageBasis === 'text'
  )
    return { ok: true, value: { unit: 'percent', value: numeric } };
  if (
    policy.materialization === 'line-height' ||
    policy.materialization === 'letter-spacing'
  )
    return { ok: true, value: { unit: 'px', value: numeric } };
  return { ok: true, value: numeric };
}
