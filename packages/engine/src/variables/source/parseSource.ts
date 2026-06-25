import type { VariableType } from '../types';
import type { ParsedLiteral } from './literalParsers';
import { parseLiteral } from './literalParsers';
import { HAS_BRACE_RE, HAS_OPERATOR_RE } from './refPatterns';
import { asPureReference, containsReference } from './references';

export type ParsedSource =
  | { kind: 'literal'; value: ParsedLiteral }
  | { kind: 'reference'; path: string }
  | { kind: 'expression'; expr: string }
  | { kind: 'invalid'; error: string };

export function parseSource(source: string, type: VariableType): ParsedSource {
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

  // Reference-free arithmetic ("25 + 3", "100 / 2"): the evaluator already
  // handles it (substituteReferences is a no-op with zero refs); only the
  // classifier gated it out. Literal is tried first above, so a WHOLE-string
  // unit literal ("50%", "16px", "-5") never reaches this fallback. But a
  // unit-bearing token inside arithmetic ("100% - 10", "5px + 2") is NOT a
  // valid literal, so it would fall through here — and expr-eval can't evaluate
  // units (it reads "%" as modulo, silently turning "100% - 10" into 100 % 10 =
  // 0). Reject any reference-free string with a unit glued to a digit so it
  // classifies as invalid (no write) rather than mis-evaluating. Unitless
  // modulo ("10 % 3") has no unit token and stays an expression.
  if (/\d(px|rem|em|%)/.test(trimmed)) {
    return { kind: 'invalid', error: `Cannot parse "${trimmed}" as ${type}: units aren't valid in arithmetic` };
  }
  if (HAS_OPERATOR_RE.test(trimmed)) return { kind: 'expression', expr: trimmed };

  return { kind: 'invalid', error: `Cannot parse "${trimmed}" as ${type}` };
}
