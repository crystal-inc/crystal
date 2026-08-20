import type { ParsedLiteral } from './literalParsers';
import type { ParsedSource } from './parseSource';
import { parseSource } from './parseSource';
import { substituteReferences } from './references';
import { normalizeExpressionUnits } from './expressionUnits';
import { hardenedParser, EXPRESSION_WHITELIST } from './hardenedParser';
import { narrowDimension } from '../narrowing';
import type { TokenType } from '../types';
import type { ResolutionResult } from '../resolution/types';
import type { TokenId } from '../types';
import { findReferences } from './references';

export type EvalLookupResult =
  | { readonly kind: 'Found'; readonly source: string }
  | { readonly kind: 'Missing'; readonly path: string }
  | {
      readonly kind: 'Conflict';
      readonly path: string;
      readonly conflictingIds: readonly TokenId[];
    }
  | {
      readonly kind: 'Invalid';
      readonly path: string;
      readonly reason: string;
    };

export type EvalContext = {
  lookup: (path: string) => EvalLookupResult;
  /**
   * Cycle-detection set. BORROWED and mutated: `evalSource` adds each path it
   * descends into and removes it again in a `finally`, so the set is observably
   * unchanged once `evalSource` returns. Must not be frozen.
   */
  visited: Set<string>;
  /** Document base font size used when expressions substitute rem/em refs. */
  baseFontSize?: number;
  /**
   * Optional per-pass cache lookup. Returns the literal a reference hop to
   * `path` (requested at `type`) would have produced, or `undefined` to fall
   * back to walking the reference. Supplied by `makeEvalContext` when the
   * caller threads a `TokenResolutionMemo`.
   *
   * The literal is the earlier walk's own object, returned verbatim — never a
   * value reconstructed from the resolved result — so a memo hit and a real hop
   * are structurally indistinguishable, unit tag included.
   */
  resolveMemoized?: (
    path: string,
    type: TokenType,
  ) => ParsedLiteral | undefined;
};

export type EvalResult = ResolutionResult<ParsedLiteral>;

export function evalSource(
  ast: ParsedSource,
  type: TokenType,
  ctx: EvalContext,
): EvalResult {
  // `visited` is a mutable backtracking set: a path is added before descending
  // into it and removed once this frame returns. Copying it per hop (the old
  // `new Set([...ctx.visited, path])`) made one resolution O(depth²).
  const descended: string[] = [];
  try {
    return evalSourceInner(ast, type, ctx, descended);
  } finally {
    for (let i = descended.length - 1; i >= 0; i -= 1)
      ctx.visited.delete(descended[i]!);
  }
}

function evalSourceInner(
  ast: ParsedSource,
  type: TokenType,
  ctx: EvalContext,
  descended: string[],
): EvalResult {
  // Reference hops are a tail call, so they are walked with a loop rather than
  // recursion — a 5000-long alias chain would otherwise blow the JS stack.
  let current = ast;
  for (;;) {
    switch (current.kind) {
      case 'invalid':
        return { kind: 'Invalid', reason: current.error };

      case 'literal':
        return { kind: 'Resolved', value: current.value };

      case 'reference': {
        if (ctx.visited.has(current.path)) {
          return {
            kind: 'Cycle',
            path: current.path,
            cycle: Object.freeze([...ctx.visited, current.path]),
          };
        }
        const memoized = ctx.resolveMemoized?.(current.path, type);
        if (memoized) return { kind: 'Resolved', value: memoized };
        const target = ctx.lookup(current.path);
        if (target.kind !== 'Found') return target;
        ctx.visited.add(current.path);
        descended.push(current.path);
        current = parseSource(target.source, type);
        continue;
      }

      case 'expression': {
        // Substitute {refs} with their numeric values, then evaluate via expr-eval.
        // This is provisional — handles dimension/number expressions only.
        // Color expressions (darken/mix/etc.) will be broadened in Phase 3.
        const expr = current.expr;
        try {
          const substitutions = new Map<string, string>();
          for (const path of findReferences(expr)) {
            if (substitutions.has(path)) continue;
            if (ctx.visited.has(path)) {
              return {
                kind: 'Cycle',
                path,
                cycle: Object.freeze([...ctx.visited, path]),
              };
            }
            const memoized = ctx.resolveMemoized?.(path, 'number');
            let sub: EvalResult;
            if (memoized) sub = { kind: 'Resolved', value: memoized };
            else {
              const target = ctx.lookup(path);
              if (target.kind !== 'Found') return target;
              ctx.visited.add(path);
              try {
                sub = evalSource(
                  parseSource(target.source, 'number'),
                  'number',
                  ctx,
                );
              } finally {
                ctx.visited.delete(path);
              }
            }
            if (sub.kind !== 'Resolved') return sub;
            if (sub.value.type !== 'dimension')
              throw new Error(`expected number, got ${sub.value.type}`);
            // Apply unit (rem/em → ×base, % → ÷100) before substituting into
            // the expression so arithmetic works in px space.
            substitutions.set(
              path,
              String(narrowDimension(sub.value, ctx.baseFontSize ?? 16)),
            );
          }
          // Units AFTER references, never before: a path may legitimately end
          // in something the unit pattern matches (`{spacing.4px}`), and
          // rewriting it while it is still a reference would corrupt the
          // lookup. Once substitution has run there are no paths left to hit.
          const substituted = normalizeExpressionUnits(
            substituteReferences(expr, (path) => substitutions.get(path)!),
            ctx.baseFontSize ?? 16,
          );
          // Hardened parser rejects non-whitelisted built-ins (`sqrt`, `random`,
          // trig, etc.) at parse time. Belt-and-braces: walk the AST after
          // parse and reject any identifier outside the whitelist that isn't
          // also a numeric literal context — catches edge cases where the
          // parser would otherwise resolve via `Math.*` reflection.
          const parsed = hardenedParser.parse(substituted);
          for (const sym of parsed.symbols({ withMembers: false })) {
            if (!EXPRESSION_WHITELIST.has(sym)) {
              return {
                kind: 'Invalid',
                reason: `Unknown identifier in expression: ${sym}`,
              };
            }
          }
          const result = parsed.evaluate({}) as unknown;
          if (typeof result !== 'number' || !Number.isFinite(result)) {
            return {
              kind: 'Invalid',
              reason: 'Expression did not evaluate to a finite number',
            };
          }
          return {
            kind: 'Resolved',
            value: { type: 'dimension', value: result, unit: null },
          };
        } catch (e) {
          return {
            kind: 'Invalid',
            reason: e instanceof Error ? e.message : String(e),
          };
        }
      }
    }
  }
}
