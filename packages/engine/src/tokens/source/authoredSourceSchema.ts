import { z } from 'zod';
import type { TokenAuthoringSchema } from '../registryTypes';
import { parseSource } from './parseSource';
import type { TokenSourceGrammar } from './literalParsers';
import { EXPRESSION_WHITELIST, hardenedParser } from './hardenedParser';
import { substituteReferences } from './references';

export function isEmptyTokenSource(type: string, source: string): boolean {
  return source.length === 0 && type === 'fontFamily';
}

/** Parse once, then apply the authoring policy supplied by the Token registry. */
export function authoredSourceSchema(
  grammar: TokenSourceGrammar,
  authoring: TokenAuthoringSchema,
  options?: readonly string[],
) {
  return z.string().transform((source, context) => {
    const parsed = isEmptyTokenSource(grammar, source)
      ? ({ kind: 'literal', value: { type: 'string', value: source } } as const)
      : parseSource(source, grammar);
    if (parsed.kind === 'invalid') {
      context.addIssue({ code: z.ZodIssueCode.custom, message: parsed.error });
      return z.NEVER;
    }
    let valid: boolean;
    if (parsed.kind === 'reference') {
      valid = authoring.functions.includes('reference');
    } else if (parsed.kind === 'expression') {
      valid =
        authoring.functions.includes('arithmetic') &&
        validExpression(parsed.expr);
    } else if (authoring.kind === 'fields') {
      valid = false;
    } else if (
      authoring.kind === 'number-source' &&
      parsed.value.type === 'dimension'
    ) {
      valid = authoring.units.includes(parsed.value.unit ?? 'unitless');
    } else {
      valid = true;
    }
    if (parsed.kind === 'literal') {
      if (authoring.kind === 'select' && !authoring.options.includes(source))
        valid = false;
      if (options && !options.includes(source)) valid = false;
    }
    if (!valid) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Source is not supported by this Token authoring policy',
      });
      return z.NEVER;
    }
    return parsed;
  });
}

function validExpression(source: string): boolean {
  let index = 0;
  const placeholders = new Set<string>();
  const substituted = substituteReferences(source, () => {
    const placeholder = `__ref_${index++}`;
    placeholders.add(placeholder);
    return placeholder;
  });
  try {
    return hardenedParser
      .parse(substituted)
      .symbols()
      .every(
        (symbol) =>
          placeholders.has(symbol) || EXPRESSION_WHITELIST.has(symbol),
      );
  } catch {
    return false;
  }
}
