import { narrowDimension } from '../narrowing';
import type { Unit } from '../resolution/units';

/**
 * A number with a unit glued to it, anywhere inside an expression.
 *
 * The number grammar is `UNIT_REGEX`'s, minus the anchors and minus the sign:
 * a leading `-` inside an expression is an OPERATOR, and letting this pattern
 * eat it would turn `8-4px` into `8` followed by a stray `-4`. Left alone, the
 * minus stays where it belongs and negation falls out of the arithmetic.
 *
 * The leading lookbehind is what keeps this LINEAR, and it is not decoration.
 * Without it, a run of N digits with no unit after it costs O(N²): `\d+` runs
 * to the end of the run and backtracks a character at a time looking for a
 * unit, and then the engine restarts that whole walk one character along, N
 * times over. An imported `$value` is an arbitrary string and no codec caps
 * its length, so a few hundred kilobytes of digits was minutes of frozen main
 * thread — re-paid on every resolution pass, not once at import.
 *
 * Refusing to start mid-number makes every position after the first fail
 * immediately, so the run is walked once.
 */
const GLUED_UNIT_RE = /(?<![\d.])(\d+(?:\.\d+)?|\.\d+)(px|rem|em|%)/g;

/** A unit a dimension literal can actually carry (`null` is "no unit"). */
export type DimensionUnit = Exclude<Unit, null>;

export interface NormalizedExpression {
  /** The expression with every KNOWN glued unit rewritten as its plain value. */
  readonly expression: string;
  /**
   * The units that were consumed, in the order first met. The evaluator loses
   * them — `1rem` and `16` are the same `16` by the time expr-eval sees either
   * — so they are reported here, and `derivedExpressionUnit` turns them into
   * the unit the RESULT carries.
   */
  readonly units: readonly DimensionUnit[];
}

/**
 * Rewrite every unit-bearing number in an expression as its plain px value.
 *
 * References are already substituted as px numbers before an expression is
 * evaluated; a unit the user typed DIRECTLY into that same expression has to
 * arrive the same way, or `{gap} + 8px` and `{gap} + {eight}` — which say the
 * same thing — stop meaning the same thing.
 *
 * Doing it as a pre-pass rather than teaching the evaluator about units also
 * settles `%`, which `expr-eval` reads as modulo: a percent GLUED to a number
 * is consumed here and never reaches the evaluator, while a spaced `10 % 3`
 * has no number glued to it and stays modulo. That is the same "a unit is
 * glued to its number" rule the literal grammar already enforces, so there is
 * one rule to know rather than two.
 *
 * Unknown units are deliberately left in place: `16pt * 2` keeps its `pt`,
 * reaches the evaluator as an unknown identifier, and is rejected there. A
 * silent pass-through would resolve it to 32 and quietly invent a length.
 */
export function normalizeExpressionUnits(
  expr: string,
  baseFontSize: number,
): NormalizedExpression {
  const units: DimensionUnit[] = [];
  const expression = expr.replace(
    GLUED_UNIT_RE,
    (_match, digits: string, unit: string) => {
      const value = Number.parseFloat(digits);
      if (!Number.isFinite(value)) return _match;
      const dimensionUnit = unit as DimensionUnit;
      if (!units.includes(dimensionUnit)) units.push(dimensionUnit);
      const px = narrowDimension(
        { type: 'dimension', value, unit: dimensionUnit },
        baseFontSize,
      );
      // Parenthesised so the substituted value cannot re-associate around a
      // neighbouring operator: `2^50%` must raise 2 to `0.5`, not to `0` then 5.
      return `(${px})`;
    },
  );
  return { expression, units };
}

/**
 * The unit an expression's RESULT carries, given the units its terms carried.
 *
 * An expression carries the DIMENSION of its terms, not their spelling:
 *
 *  - no unit anywhere → `null`. `2 * 8` is a plain number, and a Property that
 *    only takes plain numbers (rotation) accepts it.
 *  - any LENGTH (`px`, `rem`, `em`) → `'px'`. Lengths were already normalized
 *    to px before evaluation, so the result IS a px count and says so. This
 *    holds when a percentage is mixed in as well: `50% * 20px` is ten pixels,
 *    which is the whole reason a percent is read as a ratio.
 *  - only `%` → `'%'`. Nothing gave the ratio a length to be a fraction OF, so
 *    the result is still a bare percentage and must answer to the same
 *    percentage rules the literal `50%` answers to.
 *
 * That last line is the point of the whole function. Every expression used to
 * come back `unit: null`, so appending `* 1` to a value made a Property's unit
 * and percentage policy pass without ever being applied: `50%` was refused for
 * Width and `50% * 1` quietly became 0.5px. A policy that can be stepped around
 * by a no-op is not a policy.
 *
 * The reading is deliberately by TERM rather than by operator structure — it
 * asks what went in, not how it was combined. That over-approximates in one
 * direction only (a length anywhere makes the result a length), which is the
 * safe direction: it can refuse a percentage-flavoured expression a Property
 * would have accepted, never accept a length one it would have refused.
 */
export function derivedExpressionUnit(
  units: readonly DimensionUnit[],
): DimensionUnit | null {
  let sawPercent = false;
  for (const unit of units) {
    if (unit === '%') sawPercent = true;
    else return 'px';
  }
  return sawPercent ? '%' : null;
}
