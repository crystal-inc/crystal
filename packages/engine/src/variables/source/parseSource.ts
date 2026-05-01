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
  if (!literal) return { kind: 'invalid', error: `Cannot parse "${trimmed}" as ${type}` };
  return { kind: 'literal', value: literal };
}
