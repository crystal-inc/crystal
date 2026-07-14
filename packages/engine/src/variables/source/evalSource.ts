import type { ParsedLiteral } from './literalParsers';
import type { ParsedSource } from './parseSource';
import { parseSource } from './parseSource';
import { substituteReferences } from './references';
import { hardenedParser, EXPRESSION_WHITELIST } from './hardenedParser';
import { narrowDimension } from '../narrowing';
import type { VariableType } from '../types';

export type EvalContext = {
  lookup: (path: string) => string | null;
  visited: Set<string>;
  resolve?: (path: string, expectedType: VariableType) => ParsedLiteral | null;
};

type EvalResult =
  | { ok: true; value: ParsedLiteral }
  | { ok: false; error: string };

export function evalSource(
  ast: ParsedSource,
  type: VariableType,
  ctx: EvalContext,
): EvalResult {
  switch (ast.kind) {
    case 'invalid':
      return { ok: false, error: ast.error };

    case 'literal':
      return { ok: true, value: ast.value };

    case 'reference': {
      if (ctx.visited.has(ast.path)) {
        return {
          ok: false,
          error: `cycle: ${[...ctx.visited].join(' → ')} → ${ast.path}`,
        };
      }
      const resolved = ctx.resolve?.(ast.path, type);
      if (ctx.resolve)
        return resolved
          ? { ok: true, value: resolved }
          : { ok: false, error: `unresolved: ${ast.path}` };
      const targetSrc = ctx.lookup(ast.path);
      if (targetSrc === null)
        return { ok: false, error: `unresolved: ${ast.path}` };
      const nextCtx: EvalContext = {
        ...ctx,
        visited: new Set([...ctx.visited, ast.path]),
      };
      return evalSource(parseSource(targetSrc, type), type, nextCtx);
    }

    case 'expression': {
      // Substitute {refs} with their numeric values, then evaluate via expr-eval.
      // This is provisional — handles dimension/number expressions only.
      // Color expressions (darken/mix/etc.) will be broadened in Phase 3.
      try {
        const substituted = substituteReferences(ast.expr, (path) => {
          const resolved = ctx.resolve?.(path, 'number');
          if (ctx.resolve) {
            if (!resolved) throw new Error(`unresolved: ${path}`);
            if (resolved.type !== 'dimension')
              throw new Error(`expected number, got ${resolved.type}`);
            return String(narrowDimension(resolved));
          }
          const subSrc = ctx.lookup(path);
          if (subSrc === null) throw new Error(`unresolved: ${path}`);
          const sub = evalSource(parseSource(subSrc, 'number'), 'number', ctx);
          if (!sub.ok) throw new Error(sub.error);
          if (sub.value.type !== 'dimension')
            throw new Error(`expected number, got ${sub.value.type}`);
          // Apply unit (rem/em → ×base, % → ÷100) before substituting into
          // the expression so arithmetic works in px space.
          return String(narrowDimension(sub.value));
        });
        // Hardened parser rejects non-whitelisted built-ins (`sqrt`, `random`,
        // trig, etc.) at parse time. Belt-and-braces: walk the AST after
        // parse and reject any identifier outside the whitelist that isn't
        // also a numeric literal context — catches edge cases where the
        // parser would otherwise resolve via `Math.*` reflection.
        const parsed = hardenedParser.parse(substituted);
        for (const sym of parsed.symbols({ withMembers: false })) {
          if (!EXPRESSION_WHITELIST.has(sym)) {
            return {
              ok: false,
              error: `Unknown identifier in expression: ${sym}`,
            };
          }
        }
        const result = parsed.evaluate({}) as unknown;
        if (typeof result !== 'number' || !Number.isFinite(result)) {
          return {
            ok: false,
            error: 'Expression did not evaluate to a finite number',
          };
        }
        return {
          ok: true,
          value: { type: 'dimension', value: result, unit: null },
        };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    }
  }
}
