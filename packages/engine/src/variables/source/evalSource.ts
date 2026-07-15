import type { ParsedLiteral } from './literalParsers';
import type { ParsedSource } from './parseSource';
import { parseSource } from './parseSource';
import { substituteReferences } from './references';
import { hardenedParser, EXPRESSION_WHITELIST } from './hardenedParser';
import { narrowDimension } from '../narrowing';
import type { VariableType } from '../types';
import type { ResolutionResult } from '../resolution/types';
import type { VariableId } from '../types';
import { findReferences } from './references';

export type EvalLookupResult =
  | { readonly kind: 'Found'; readonly source: string }
  | { readonly kind: 'Missing'; readonly path: string }
  | {
      readonly kind: 'Conflict';
      readonly path: string;
      readonly conflictingIds: readonly VariableId[];
    }
  | { readonly kind: 'Invalid'; readonly path: string; readonly reason: string };

export type EvalContext = {
  lookup: (path: string) => EvalLookupResult;
  visited: Set<string>;
};

export type EvalResult = ResolutionResult<ParsedLiteral>;

export function evalSource(ast: ParsedSource, type: VariableType, ctx: EvalContext): EvalResult {
  switch (ast.kind) {
    case 'invalid':
      return { kind: 'Invalid', reason: ast.error };

    case 'literal':
      return { kind: 'Resolved', value: ast.value };

    case 'reference': {
      if (ctx.visited.has(ast.path)) {
        return {
          kind: 'Cycle',
          path: ast.path,
          cycle: Object.freeze([...ctx.visited, ast.path]),
        };
      }
      const target = ctx.lookup(ast.path);
      if (target.kind !== 'Found') return target;
      const nextCtx: EvalContext = { ...ctx, visited: new Set([...ctx.visited, ast.path]) };
      return evalSource(parseSource(target.source, type), type, nextCtx);
    }

    case 'expression': {
      // Substitute {refs} with their numeric values, then evaluate via expr-eval.
      // This is provisional — handles dimension/number expressions only.
      // Color expressions (darken/mix/etc.) will be broadened in Phase 3.
      try {
        const substitutions = new Map<string, string>();
        for (const path of findReferences(ast.expr)) {
          if (substitutions.has(path)) continue;
          if (ctx.visited.has(path)) {
            return {
              kind: 'Cycle',
              path,
              cycle: Object.freeze([...ctx.visited, path]),
            };
          }
          const target = ctx.lookup(path);
          if (target.kind !== 'Found') return target;
          const sub = evalSource(parseSource(target.source, 'number'), 'number', {
            ...ctx,
            visited: new Set([...ctx.visited, path]),
          });
          if (sub.kind !== 'Resolved') return sub;
          if (sub.value.type !== 'dimension')
            throw new Error(`expected number, got ${sub.value.type}`);
          // Apply unit (rem/em → ×base, % → ÷100) before substituting into
          // the expression so arithmetic works in px space.
          substitutions.set(path, String(narrowDimension(sub.value)));
        }
        const substituted = substituteReferences(ast.expr, (path) => substitutions.get(path)!);
        // Hardened parser rejects non-whitelisted built-ins (`sqrt`, `random`,
        // trig, etc.) at parse time. Belt-and-braces: walk the AST after
        // parse and reject any identifier outside the whitelist that isn't
        // also a numeric literal context — catches edge cases where the
        // parser would otherwise resolve via `Math.*` reflection.
        const parsed = hardenedParser.parse(substituted);
        for (const sym of parsed.symbols({ withMembers: false })) {
          if (!EXPRESSION_WHITELIST.has(sym)) {
            return { kind: 'Invalid', reason: `Unknown identifier in expression: ${sym}` };
          }
        }
        const result = parsed.evaluate({}) as unknown;
        if (typeof result !== 'number' || !Number.isFinite(result)) {
          return { kind: 'Invalid', reason: 'Expression did not evaluate to a finite number' };
        }
        return {
          kind: 'Resolved',
          value: { type: 'dimension', value: result, unit: null },
        };
      } catch (e) {
        return { kind: 'Invalid', reason: e instanceof Error ? e.message : String(e) };
      }
    }
  }
}
