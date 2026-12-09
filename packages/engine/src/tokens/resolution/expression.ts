import { substituteReferences } from '../source/references';
import {
  hardenedParser as parser,
  EXPRESSION_WHITELIST as WHITELIST,
} from '../source/hardenedParser';

/**
 * Evaluate a math expression with Token references.
 *
 * - References: `{dot.path}` or `$dot.path` — resolved via `resolve` callback.
 * - Returns undefined on: empty input, syntax error, unresolved reference,
 *   unknown function (not in whitelist), division by zero, non-finite result.
 */
export function evaluateExpression(
  expr: string,
  resolve: (path: string) => number | undefined,
): number | undefined {
  const trimmed = expr.trim();
  if (trimmed.length === 0) return undefined;

  // Replace each Token reference with a unique identifier expr-eval treats as
  // one of ITS variables — `variables` below is expr-eval's evaluation scope,
  // not this domain's word. Track placeholder→value in a map.
  const variables: Record<string, number> = {};
  let placeholderIdx = 0;
  const placeholderByPath = new Map<string, string>();
  const UNRESOLVED = '__UNRESOLVED_REF__';

  let unresolved = false;
  const substituted = substituteReferences(trimmed, (path) => {
    let placeholder = placeholderByPath.get(path);
    if (!placeholder) {
      placeholder = `__ref_${placeholderIdx++}`;
      placeholderByPath.set(path, placeholder);
    }
    const value = resolve(path);
    if (value === undefined) {
      unresolved = true;
      return UNRESOLVED;
    }
    variables[placeholder] = value;
    return placeholder;
  });

  if (unresolved) return undefined;

  try {
    const parsed = parser.parse(substituted);

    // Reject any identifier that isn't a whitelisted function or a
    // reference placeholder. Disallowed built-in unary ops like `sqrt`
    // are turned off in the Parser config, so they appear here as
    // unresolved symbols rather than being silently evaluated.
    const placeholders = new Set(placeholderByPath.values());
    for (const sym of parsed.symbols()) {
      if (placeholders.has(sym)) continue;
      if (!WHITELIST.has(sym)) return undefined;
    }

    const result = parsed.evaluate(variables) as unknown;
    if (typeof result !== 'number' || !Number.isFinite(result))
      return undefined;
    return result;
  } catch {
    return undefined;
  }
}
