import { Project, SyntaxKind } from 'ts-morph';
import { SYNTAX_TO_METHOD } from './syntaxMap';

/** Names that look like universal API (mapped or not) so we can report unknowns. */
const isApiShaped = (name: string): boolean => name in SYNTAX_TO_METHOD;

/**
 * Imperative verb prefixes that mark a call as "universal-API-shaped". A camel
 * hump after the verb (`createRectangle`, `doSomethingWeird`) keeps this narrow
 * enough that built-in method calls (`Math.max`, `console.log`) never match.
 */
const API_SHAPED_CALL = /^(create|add|set|get|append|remove|do)[A-Z]/;

export function analyzeSource(code: string): { methods: Set<string>; unknown: Set<string> } {
  const project = new Project({ useInMemoryFileSystem: true });
  const sf = project.createSourceFile('__plugin__.ts', code, { overwrite: true });

  const methods = new Set<string>();
  const unknown = new Set<string>();

  // Property accesses: r.width, r.fills, tx.createRectangle, u.selection …
  for (const pa of sf.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
    const name = pa.getName();
    const method = SYNTAX_TO_METHOD[name];
    if (method) methods.add(method);
  }

  // Bare call identifiers that look like API but map to nothing (diagnostics).
  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const expr = call.getExpression();
    if (expr.getKind() === SyntaxKind.PropertyAccessExpression) {
      const name = expr.asKindOrThrow(SyntaxKind.PropertyAccessExpression).getName();
      if (!isApiShaped(name) && API_SHAPED_CALL.test(name)) {
        unknown.add(name);
      }
    }
  }

  return { methods, unknown };
}
