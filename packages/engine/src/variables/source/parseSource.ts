import type { VariableType } from '../types';
import type { ParsedLiteral } from './literalParsers';
import { parseLiteral } from './literalParsers';
import { PURE_REF_RE, HAS_BRACE_RE } from './refPatterns';

export type ParsedSource =
  | { kind: 'literal'; value: ParsedLiteral }
  | { kind: 'reference'; path: string }
  | { kind: 'expression'; expr: string }
  | { kind: 'invalid'; error: string };

const HAS_OPERATOR_RE = /[+\-*/%^]|\b(roundTo|lerp|min|max|darken|lighten|mix|alpha)\(/;

export function parseSource(source: string, type: VariableType): ParsedSource {
  const trimmed = source.trim();
  if (!trimmed) return { kind: 'invalid', error: 'Empty source' };

  const refMatch = trimmed.match(PURE_REF_RE);
  if (refMatch) return { kind: 'reference', path: refMatch[1]! };

  if (HAS_BRACE_RE.test(trimmed) && HAS_OPERATOR_RE.test(trimmed)) {
    return { kind: 'expression', expr: trimmed };
  }

  if (HAS_BRACE_RE.test(trimmed)) {
    return { kind: 'invalid', error: `Unbalanced braces in: ${trimmed}` };
  }

  const literal = parseLiteral(trimmed, type);
  if (!literal) return { kind: 'invalid', error: `Cannot parse "${trimmed}" as ${type}` };
  return { kind: 'literal', value: literal };
}
