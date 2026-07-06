import { Node, Project, SyntaxKind } from 'ts-morph';
import { SYNTAX_TO_METHOD } from './syntaxMap';
import { descriptorForConfigField } from '../capabilities/descriptor';

/** Names that look like universal API (mapped or not) so we can report unknowns. */
const isApiShaped = (name: string): boolean => name in SYNTAX_TO_METHOD;

/**
 * Imperative verb prefixes that mark a call as "universal-API-shaped". A camel
 * hump after the verb (`createRectangle`, `createWeirdThing`) keeps this narrow
 * enough that built-in method calls (`Math.max`, `console.log`) never match.
 */
const API_SHAPED_CALL = /^(create|add|set|get|append|remove)[A-Z]/;

/** A `create<Kind>(config)` call — its first arg is a create-config object. */
const CREATE_CALL = /^create[A-Z]/;

/**
 * Resolve a create-config object KEY to the capability method it configures.
 *
 * The descriptor (`descriptorForConfigField`) is the source of truth for
 * config-only fields — `effects`, `clipContent`, … — which have no
 * settable-property spelling. Fields that ALSO have a property-set spelling are
 * resolved through `SYNTAX_TO_METHOD` first so the config-on-create form and the
 * property-set form report the SAME capability. This matters for `fills`: the
 * analyzer widens it to the gradient-capable key (`node.gradientFill`) because a
 * solid-vs-gradient classification is a runtime concern the static pass can't
 * make, and `SYNTAX_TO_METHOD` is where that conservative widening already
 * lives. Both tables' values are descriptor method keys — there is no parallel
 * capability source, only a syntactic-alias layer over the descriptor.
 */
function methodForConfigField(field: string): string | undefined {
  return SYNTAX_TO_METHOD[field] ?? descriptorForConfigField(field)?.method;
}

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

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const expr = call.getExpression();
    if (expr.getKind() !== SyntaxKind.PropertyAccessExpression) continue;
    const name = expr.asKindOrThrow(SyntaxKind.PropertyAccessExpression).getName();

    // Bare call identifiers that look like API but map to nothing (diagnostics).
    if (!isApiShaped(name) && API_SHAPED_CALL.test(name)) {
      unknown.add(name);
    }

    // Create-config object literal: `tx.createRectangle({ fills, cornerRadius, … })`.
    // Each config KEY implies the capability it configures.
    if (!CREATE_CALL.test(name)) continue;
    const firstArg = call.getArguments()[0];
    if (!firstArg || firstArg.getKind() !== SyntaxKind.ObjectLiteralExpression) continue;
    for (const prop of firstArg.asKindOrThrow(SyntaxKind.ObjectLiteralExpression).getProperties()) {
      if (!Node.isPropertyAssignment(prop) && !Node.isShorthandPropertyAssignment(prop)) continue;
      const method = methodForConfigField(prop.getName());
      if (method) methods.add(method);
      // An unknown config key (typo, host-specific field with no descriptor row)
      // is silently ignored — the same convention as an unmapped property access.
    }
  }

  return { methods, unknown };
}
