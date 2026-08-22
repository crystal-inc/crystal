import { DEFAULT_BASE_FONT_SIZE, narrowNumber } from '../narrowing';
import { makeEvalContext } from '../resolution/context';
import { resolveTokenSource } from '../resolution/references';
import { parseSource } from '../source/parseSource';
import type { Token, TokenType } from '../types';
import { expectedTypeForTarget } from './scoping';
import type { BindingTarget } from './targets';

export interface ResolvedNumericBindingSource {
  readonly value: number;
  /** Null when the authored text is only a redundant unitless literal. */
  readonly source: string | null;
}

/**
 * Resolve one numeric property source without mutating a scene. The binding
 * domain owns both parsing and source-retention policy so Product can combine
 * the resolved property write and binding metadata in one semantic edit batch.
 */
export function resolveNumericBindingSource(
  target: BindingTarget,
  source: string,
  context: ReadonlyMap<string, Token>,
  baseFontSize = DEFAULT_BASE_FONT_SIZE,
): ResolvedNumericBindingSource | null {
  const type = expectedTypeForTarget(target) as TokenType;
  const parsed = parseSource(source, type);
  if (parsed.kind === 'invalid') return null;

  // The base font size reaches the EVALUATION, not only the final narrow
  // below: a literal `1rem` is narrowed on line 39, but `1rem * 2` is turned
  // into a plain number inside `evalSource`, so leaving it out there meant
  // literals honoured the document and expressions did not.
  const resolved = resolveTokenSource(
    source,
    type,
    makeEvalContext(context, new Set(), undefined, baseFontSize),
  );
  if (resolved.kind !== 'Resolved') return null;

  let value: number;
  try {
    value = narrowNumber(resolved.value, baseFontSize);
  } catch {
    return null;
  }

  const isTrivial =
    parsed.kind === 'literal' &&
    parsed.value.type === 'dimension' &&
    parsed.value.unit === null;
  return { value, source: isTrivial ? null : source };
}
