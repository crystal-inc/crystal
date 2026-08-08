import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * `transformAffine` is the only place a node transform becomes a matrix.
 *
 * That is a claim about the SHAPE of the code, not about any value, so no test
 * over inputs and outputs can hold it: a second, hand-rolled converter agrees
 * with the canonical one on every rectangle and only diverges once a node is
 * sheared — silently, with no error and no exception, because a wrong matrix is
 * still a matrix. Exactly that happened twice while this model was being built
 * (`svg-export/serialize.ts` grew a private `nodeLocalAffine`; four call sites
 * dropped `skew` into a default parameter). Both were found by reading, not by a
 * failing test.
 *
 * So this file reads the source. It asserts three things, each one guarding
 * something the compiler and the behavioural suites cannot see:
 *
 *  1. whole files that have no business doing angle math contain none, so a NEW
 *     private converter is caught wherever in them it is put;
 *  2. the SVG export encodes no shear in SVG's named operations, which is the
 *     one wrong answer trigonometry-hunting cannot see;
 *  3. the geometry entry points declare `skew` with NO default value — which is
 *     what lets the compiler do the per-call-site work itself.
 */

const SRC = join(__dirname, '../../src');

/**
 * Any of these means a function is deriving a matrix from an angle by hand.
 * `Math.PI` is included on purpose: `(deg * Math.PI) / 180` is the first line of
 * every hand-rolled converter, and catching it catches the copy before its
 * `cos`/`sin` are even written. The inverse functions are here because a matrix
 * can also be built by SOLVING for angles (an SVD-style `rotate·scale·rotate`
 * decomposition reaches for `acos`), not only by evaluating them.
 *
 * `Math.hypot` is deliberately absent: it measures a length, which the guarded
 * files may legitimately do.
 */
const TRIGONOMETRY = /Math\.(?:sin|cos|tan|asin|acos|atan2?|sinh|cosh|tanh|PI)\b/;

/**
 * SVG's two named shear operations. Both take an angle and need no `Math.*` at
 * all, so they slip past {@link TRIGONOMETRY} entirely — and the naive
 * `skewX(skew)` is WRONG for this model: SVG's `skewX` builds the Y axis as
 * `(tan k, 1)`, which is not a unit vector, whereas the engine's `K` builds
 * `(sin k, cos k)`, which is. The faithful named form is `skewX(k) scale(1, cos k)`.
 *
 * That is render-core's mutation M4 from the previous task, in a second
 * notation: there it was caught only by a side-LENGTH assertion, because the
 * shear is present and merely the wrong size.
 */
const SVG_NAMED_SHEAR = /\bskew[XY]\s*\(/;

const OFFENCE =
  'This builds a transform from an angle itself instead of calling ' +
  '`transformAffine`. A second converter agrees with the canonical one on every ' +
  'rectangle and silently disagrees on a sheared node — no error, no exception, ' +
  'just wrong geometry.';

/**
 * Files where NO function may do angle math — the rule that catches a private
 * converter someone adds under a name nobody thought to list.
 *
 * Each one handles node transforms and has no other reason to touch an angle:
 * the world-transform composition, the three bounds-and-corners surfaces, the
 * flip algebra, and both halves of the SVG export (`serialize.ts` is where the
 * deleted duplicate lived; `svgTransform.ts` is the remaining place the engine
 * still describes a transform in its own notation).
 *
 * `geometry/transform.ts` USED TO BE EXEMPT, and the exemption was a per-
 * function allow-list rather than a file rule for one reason only: the file also
 * hosted the gesture mathematics (`computeScaleSingle`, `computeScale`) that
 * projected a cursor delta onto a node's local axes with trigonometry of its
 * own. Those are gone — a scale is now a resize with its axes coupled and its
 * subtree carried, composed as one matrix per scope by
 * `@repo/engine/selection` — so the whole file is trig-free and gets the
 * stronger rule. The routines that used to need the carve-out
 * (`computeResize`, `computeResizeSingle`, `computeRotate`, `computeScale`,
 * `computeScaleSingle`) have no callers left and were deleted outright rather
 * than migrated.
 *
 * ADD to this list as a file becomes trig-free. It may grow; it must never
 * shrink — a file leaving it means the migration regressed.
 */
const FILES_WITHOUT_TRIGONOMETRY: readonly string[] = [
  'geometry/transform.ts',
  'geometry/worldTransform.ts',
  'geometry/bounds.ts',
  'geometry/flip.ts',
  'svg-export/serialize.ts',
  'svg-export/svgTransform.ts',
];

/**
 * Geometry entry points taking a skew ANGLE positionally, and the parameter that
 * carries it.
 *
 * The rule is that the parameter has no DEFAULT. A default is what made this
 * class of bug silent: `skewDeg = 0` compiles at a five-argument call, returns
 * the corners of a different, unsheared shape, and reports nothing. Without one,
 * the compiler's arity check visits every call site — present and future — which
 * is why this file asserts the property that makes that possible rather than
 * re-walking the call sites itself.
 */
const SKEW_MUST_BE_EXPLICIT: ReadonlyArray<
  readonly [file: string, fn: string, param: string]
> = [
  ['geometry/transform.ts', 'getRotatedCornersWorld', 'skewDeg'],
  ['geometry/transform.ts', 'boundsForTransformedBox', 'skew'],
];

/** Source with comments removed, so prose about `Math.cos` is never an offence. */
function codeOf(file: string): string {
  return readFileSync(join(SRC, file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
}

function declarationIndex(source: string, name: string): number {
  const at = source.search(
    new RegExp(`^(?:export\\s+)?(?:async\\s+)?function ${name}\\b`, 'm'),
  );
  if (at === -1) {
    throw new Error(
      `${name} no longer exists under that name. Update this list to match the ` +
        'migration — never drop the rule to make the test pass.',
    );
  }
  return at;
}

/** A function's parameter list, parentheses excluded. */
function parameterList(file: string, name: string): string {
  const source = codeOf(file);
  const open = source.indexOf('(', declarationIndex(source, name));
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '(') depth++;
    else if (source[i] === ')') {
      depth--;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  throw new Error(`Unbalanced parentheses in ${name}'s signature (${file})`);
}

describe('the canonical converter is the only matrix builder', () => {
  it.each(FILES_WITHOUT_TRIGONOMETRY)('%s does no trigonometry anywhere', (file) => {
    expect(TRIGONOMETRY.test(codeOf(file)), `${file}: ${OFFENCE}`).toBe(false);
  });

  /**
   * What this DOES and does NOT guarantee, stated precisely because the
   * distinction is the whole value of the rule.
   *
   * It closes the one hole trigonometry-hunting cannot see. Together the two
   * rules leave `svgTransform.ts` no way to express a shear in SVG's named
   * operations: the faithful form needs `Math.cos` and is caught above, the
   * naive form needs nothing and is caught here. What remains is
   * `matrix(a b c d e f)` taken straight from `transformAffine` — which is the
   * intended fix for this file's documented skew gap, and the only form that
   * cannot drift from the canonical converter at all.
   *
   * It does NOT verify that what the file emits is FAITHFUL. Nothing here reads
   * the emitted attribute. Only closing the gap and pinning the parsed output
   * against `transformAffine` over a sheared corpus would do that, and that test
   * cannot be written while the gap is open, because it would be red.
   */
  it('svg-export/svgTransform.ts encodes no shear in SVG named operations', () => {
    expect(
      SVG_NAMED_SHEAR.test(codeOf('svg-export/svgTransform.ts')),
      'svgTransform.ts emits an SVG skewX/skewY. Bare `skewX(k)` builds a ' +
        'NON-UNIT Y axis — a shear of the wrong size, drawn with no error. The ' +
        'faithful named form needs a `scale(1, cos k)` alongside it, which the ' +
        'trigonometry rule then rejects. Emit `transformAffine`s matrix instead.',
    ).toBe(false);
  });

  it.each(SKEW_MUST_BE_EXPLICIT)(
    '%s :: %s() takes %s with no default value',
    (file, fn, param) => {
      const params = parameterList(file, fn);
      expect(params, `${fn} no longer takes a ${param} parameter at all.`).toMatch(
        new RegExp(`\\b${param}\\s*:\\s*number\\b`),
      );
      expect(
        params,
        `${fn}'s ${param} has a default value. That is what makes a dropped skew ` +
          'silent: the call compiles with one argument missing and returns the ' +
          'corners of an unsheared shape. Make every caller state its choice.',
      ).not.toMatch(new RegExp(`\\b${param}\\b[^,)]*=`));
    },
  );
});
