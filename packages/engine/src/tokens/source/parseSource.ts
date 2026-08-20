import type { ParsedLiteral, TokenSourceGrammar } from './literalParsers';
import { parseLiteral } from './literalParsers';
import { HAS_BRACE_RE, HAS_OPERATOR_RE } from './refPatterns';
import { asPureReference, containsReference } from './references';

export type ParsedSource =
  | { kind: 'literal'; value: ParsedLiteral }
  | { kind: 'reference'; path: string }
  | { kind: 'expression'; expr: string }
  | { kind: 'invalid'; error: string };

export function parseSource(
  source: string,
  type: TokenSourceGrammar,
): ParsedSource {
  const trimmed = source.trim();
  if (!trimmed) return { kind: 'invalid', error: 'Empty source' };

  const purePath = asPureReference(trimmed);
  if (purePath !== null) return { kind: 'reference', path: purePath };

  if (containsReference(trimmed) && HAS_OPERATOR_RE.test(trimmed)) {
    return { kind: 'expression', expr: trimmed };
  }

  if (containsReference(trimmed)) {
    return { kind: 'invalid', error: `Source contains references without an expression operator: ${trimmed}` };
  }

  if (HAS_BRACE_RE.test(trimmed)) {
    return { kind: 'invalid', error: `Unbalanced braces in: ${trimmed}` };
  }

  const literal = parseLiteral(trimmed, type);
  if (literal) return { kind: 'literal', value: literal };

  // Reference-free arithmetic ("25 + 3", "100 / 2", "1rem + 8px"): the
  // evaluator handles it (substituteReferences is a no-op with zero refs).
  // Literal is tried first above, so a WHOLE-string unit literal ("50%",
  // "16px", "-5") never reaches this fallback — only a unit INSIDE arithmetic
  // does, and `normalizeExpressionUnits` turns each one into its px value
  // before the evaluator sees it. That pre-pass is also what keeps `%`
  // unambiguous: a percent glued to a number is consumed as a unit, a spaced
  // "10 % 3" has nothing glued to it and stays modulo.
  if (HAS_OPERATOR_RE.test(trimmed)) return { kind: 'expression', expr: trimmed };

  return { kind: 'invalid', error: `Cannot parse "${trimmed}" as ${type}` };
}
