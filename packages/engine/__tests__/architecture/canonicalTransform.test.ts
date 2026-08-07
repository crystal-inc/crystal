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
 *  1. named transform-building functions do no trigonometry of their own;
 *  2. whole files that have no business doing angle math contain none, so a NEW
 *     private converter is caught wherever in them it is put;
 *  3. the geometry entry points declare `skew` with NO default value — which is
 *     what lets the compiler do the per-call-site work of rule 3 itself.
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
 * Functions that build a NODE TRANSFORM and are already routed through the
 * canonical converter. The list is per-function, not per-file, because
 * `geometry/transform.ts` also hosts GESTURE mathematics (`computeScaleSingle`,
 * `computeScale`) which projects a cursor delta onto a node's local axes and
 * legitimately owns its own trigonometry until it migrates in its own phase. A
 * file-scoped rule here would therefore be red for a reason that is not a
 * defect, and exempting the whole file would protect nothing.
 *
 * The resize AND rotate halves of that list are gone rather than migrated:
 * `@repo/engine/selection` composes one matrix per scope and
 * `applyScopeTransform` decomposes it, so nothing on either path builds a
 * transform from an angle of its own, and the routines that did
 * (`computeResize`, `computeResizeSingle`, `computeRotate`) have no callers left
 * and were deleted outright.
 *
 * ADD to this list as those functions migrate. It may grow; it must never
 * shrink — an entry that no longer holds means the migration regressed, and
 * `functionSource` throws rather than skipping a name it cannot find, so a
 * renamed or deleted function fails loudly instead of quietly protecting
 * nothing.
 */
const MUST_BE_TRIG_FREE: ReadonlyArray<readonly [file: string, fn: string]> = [
  ['geometry/transform.ts', 'getRotatedCornersWorld'],
  ['geometry/transform.ts', 'boundsForTransformedBox'],
  ['geometry/transform.ts', 'computeCombinedBounds'],
  ['geometry/transform.ts', 'getNodeBoundsRelativeToAncestor'],
];

/**
 * Files where NO function may do angle math — the rule that catches a private
 * converter someone adds under a name nobody thought to list.
 *
 * Each one handles node transforms and has no other reason to touch an angle:
 * the world-transform composition, the two bounds surfaces, the flip algebra,
 * and both halves of the SVG export (`serialize.ts` is where the deleted
 * duplicate lived; `svgTransform.ts` is the remaining place the engine still
 * describes a transform in its own notation).
 */
const FILES_WITHOUT_TRIGONOMETRY: readonly string[] = [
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

/**
 * A function's body: from its declaration to the next top-level declaration.
 * Comments are already gone, so a trailing doc block cannot leak in.
 */
function functionSource(file: string, name: string): string {
  const source = codeOf(file);
  const rest = source.slice(declarationIndex(source, name) + 1);
  const end = rest.search(
    /^(?:export\s+)?(?:async\s+)?(?:function|const|let|class|interface|type|enum)\s/m,
  );
  return end === -1 ? rest : rest.slice(0, end);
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
  it.each(MUST_BE_TRIG_FREE)('%s :: %s() does no trigonometry', (file, fn) => {
    expect(TRIGONOMETRY.test(functionSource(file, fn)), `${fn}: ${OFFENCE}`).toBe(false);
  });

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
