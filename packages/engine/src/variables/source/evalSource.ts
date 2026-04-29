import { Parser } from 'expr-eval';
import type { ParsedLiteral } from './literalParsers';
import type { ParsedSource } from './parseSource';
import { parseSource } from './parseSource';
import { substituteReferences } from './references';
import { narrowDimension } from '../narrowing';
import type { VariableType } from '../types';

export type EvalContext = {
  lookup: (path: string) => string | null;
  visited: Set<string>;
};

type EvalResult =
  | { ok: true; value: ParsedLiteral }
  | { ok: false; error: string };

const parser = new Parser();

export function evalSource(ast: ParsedSource, type: VariableType, ctx: EvalContext): EvalResult {
  switch (ast.kind) {
    case 'invalid':
      return { ok: false, error: ast.error };

    case 'literal':
      return { ok: true, value: ast.value };

    case 'reference': {
      if (ctx.visited.has(ast.path)) {
        return { ok: false, error: `cycle: ${[...ctx.visited].join(' → ')} → ${ast.path}` };
      }
      const targetSrc = ctx.lookup(ast.path);
      if (targetSrc === null) return { ok: false, error: `unresolved: ${ast.path}` };
      const nextCtx: EvalContext = { ...ctx, visited: new Set([...ctx.visited, ast.path]) };
      return evalSource(parseSource(targetSrc, type), type, nextCtx);
    }

    case 'expression': {
      // Substitute {refs} with their numeric values, then evaluate via expr-eval.
      // This is provisional — handles dimension/number expressions only.
      // Color expressions (darken/mix/etc.) will be broadened in Phase 3.
      try {
        const substituted = substituteReferences(ast.expr, (path) => {
          const subSrc = ctx.lookup(path);
          if (subSrc === null) throw new Error(`unresolved: ${path}`);
          const sub = evalSource(parseSource(subSrc, 'number'), 'number', ctx);
          if (!sub.ok) throw new Error(sub.error);
          if (sub.value.type !== 'dimension') throw new Error(`expected number, got ${sub.value.type}`);
          // Apply unit (rem/em → ×base, % → ÷100) before substituting into
          // the expression so arithmetic works in px space.
          return String(narrowDimension(sub.value));
        });
        const result = parser.evaluate(substituted) as unknown;
        if (typeof result !== 'number' || !Number.isFinite(result)) {
          return { ok: false, error: 'Expression did not evaluate to a finite number' };
        }
        return { ok: true, value: { type: 'dimension', value: result, unit: null } };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    }
  }
}
