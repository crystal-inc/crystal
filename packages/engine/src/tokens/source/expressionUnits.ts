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
): string {
  return expr.replace(GLUED_UNIT_RE, (_match, digits: string, unit: string) => {
    const value = Number.parseFloat(digits);
    if (!Number.isFinite(value)) return _match;
    const px = narrowDimension(
      { type: 'dimension', value, unit: unit as Exclude<Unit, null> },
      baseFontSize,
    );
    // Parenthesised so the substituted value cannot re-associate around a
    // neighbouring operator: `2^50%` must raise 2 to `0.5`, not to `0` then 5.
    return `(${px})`;
  });
}
