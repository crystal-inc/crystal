import type { ParsedLiteral } from './literalParsers';
import type { ParsedSource } from './parseSource';
import { parseSource } from './parseSource';
import { substituteReferences } from './references';
import {
  derivedExpressionUnit,
  normalizeExpressionUnits,
  type DimensionUnit,
} from './expressionUnits';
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
  /**
   * The document's base font size — what a `rem` is worth here.
   *
   * REQUIRED. `makeEvalContext` is the only builder and always resolves one
   * (explicit override → the resolution context's own → `DEFAULT_BASE_FONT_SIZE`),
   * so an eval context never has to guess and no reader has to write `?? 16`.
   */
  baseFontSize: number;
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
          // What the terms carried, for `derivedExpressionUnit` below. A
          // reference contributes its resolved literal's unit; a unit typed
          // straight into the expression is contributed by
          // `normalizeExpressionUnits`, which is the only thing that sees one.
          const termUnits: DimensionUnit[] = [];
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
            if (sub.value.unit !== null && !termUnits.includes(sub.value.unit)) {
              termUnits.push(sub.value.unit);
            }
            // Apply unit (rem/em → ×base, % → ÷100) before substituting into
            // the expression so arithmetic works in px space.
            substitutions.set(
              path,
              String(narrowDimension(sub.value, ctx.baseFontSize)),
            );
          }
          // Units AFTER references, never before: a path may legitimately end
          // in something the unit pattern matches (`{spacing.4px}`), and
          // rewriting it while it is still a reference would corrupt the
          // lookup. Once substitution has run there are no paths left to hit.
          const normalized = normalizeExpressionUnits(
            substituteReferences(expr, (path) => substitutions.get(path)!),
            ctx.baseFontSize,
          );
          for (const unit of normalized.units) {
            if (!termUnits.includes(unit)) termUnits.push(unit);
          }
          const substituted = normalized.expression;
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
          // THE RULE: an expression's result carries the DIMENSION of its
          // terms, not their spelling. A length anywhere makes the result a
          // px length (lengths were normalized to px before evaluation, so
          // `result` already IS that px count). Percentages alone leave it a
          // bare percentage. Nothing at all leaves it a plain number. See
          // `derivedExpressionUnit` for why each of the three, and for what
          // went wrong while every expression came back unitless.
          //
          // `%` is the one case that has to be re-expressed: the evaluator
          // worked in RATIO space, because that is what lets `50% * 20px` be
          // ten, while a `%` literal's `value` is the percentage itself (`50%`
          // is `{ value: 50 }`). Multiplying back by a hundred is what makes
          // `120% * 1` the same literal as `120%` — same unit, same number,
          // same verdict from any Property policy that reads it.
          //
          // The trip out and back is a divide and a multiply in binary
          // floating point, so it is exact for the round percentages a
          // designer types and can land an ulp off for others (`7%` becomes
          // `0.07`, which is not 7/100). That is the arithmetic the user asked
          // for rather than a lost unit: the VERDICT is identical either way,
          // and the number differs by less than a display digit.
          const unit = derivedExpressionUnit(termUnits);
          return {
            kind: 'Resolved',
            value: {
              type: 'dimension',
              value: unit === '%' ? result * 100 : result,
              unit,
            },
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
