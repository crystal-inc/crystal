import type { Affine2D } from '@repo/engine/geometry';
import type { TransformComponent } from '@repo/engine/nodes';
import { expect } from 'vitest';

/**
 * Support module for the two specs that check the accessibility mirror reports
 * the SAME geometry the canvas draws: `SpatialMirrorDom.dom.test.tsx` (jsdom,
 * reads the CSS transform list the mirror wrote) and
 * `SpatialMirrorAffine.browser.test.ts` (real Chromium, reads the matrix the CSS
 * engine resolved that list to). Both compare against `transformAffine` for the
 * same transform, so agreement is only possible if the CSS list means what it
 * looks like — a substring check on `skew(` could not tell the difference.
 *
 * The `_` prefix marks it a non-runnable support module per testing-conventions;
 * it matches no project's include glob. Mirrors `_accessibilityCorpus.ts`.
 */

/** One transform the mirror must reproduce exactly. */
export interface MirrorAffineCase {
  readonly name: string;
  readonly transform: TransformComponent;
}

/**
 * The corpus both specs drive.
 *
 * Chosen so every plausible way of getting the CSS wrong moves at least one
 * matrix component by O(1) rather than by a rounding error:
 *   - skew absent, and skew explicitly `0` — the rows that pin "adding the field
 *     changed nothing" for every node that has no shear;
 *   - skew with no rotation, in both signs — isolates the SIGN of `skewX`, which
 *     a rotated case can disguise;
 *   - rotation together with skew — the two are independent and must not collapse
 *     into one another;
 *   - skew together with a flip — pins the reflection to the RIGHT of the
 *     rotate-skew matrix, where `transformAffine` puts it;
 *   - a rotation past a half turn — no accidental absolute values or wrapping;
 *   - a shear near the persistable bound, where the Y axis is nearly parallel to
 *     the X axis and the compensating vertical scale is at its smallest.
 */
export const MIRROR_AFFINE_CASES: readonly MirrorAffineCase[] = [
  {
    name: 'skew absent',
    transform: { x: 200, y: 200, width: 100, height: 80, rotation: 15 },
  },
  {
    name: 'skew explicitly zero',
    transform: { x: 200, y: 200, width: 100, height: 80, rotation: 15, skew: 0 },
  },
  {
    name: 'skew alone',
    transform: { x: -30, y: 15, width: 120, height: 40, rotation: 0, skew: 30 },
  },
  {
    name: 'negative skew alone',
    transform: { x: 12, y: 34, width: 90, height: 70, rotation: 0, skew: -30 },
  },
  {
    name: 'rotation and skew',
    transform: { x: 150, y: 150, width: 100, height: 100, rotation: 45, skew: 30 },
  },
  {
    name: 'rotation past a half turn with negative skew',
    transform: { x: 7, y: -9, width: 90, height: 110, rotation: 200, skew: -12.5 },
  },
  {
    name: 'flip without skew',
    transform: { x: 5, y: 5, width: 50, height: 50, rotation: 45, flipHorizontal: true },
  },
  {
    name: 'flip with skew',
    transform: { x: 0, y: 0, width: 64, height: 48, rotation: 15, skew: 30, flipHorizontal: true },
  },
  {
    name: 'flip with negative skew past a half turn',
    transform: { x: 80, y: 20, width: 120, height: 60, rotation: 200, skew: -60, flipHorizontal: true },
  },
  {
    name: 'shear near the persistable bound',
    transform: { x: 30, y: 30, width: 100, height: 100, rotation: 10, skew: 89 },
  },
];

const AFFINE_KEYS = ['a', 'b', 'c', 'd', 'tx', 'ty'] as const;

/**
 * Assert two matrices agree component by component, within `tolerance`.
 *
 * Compared as six scalars rather than with `toEqual` so a failure names the
 * component that drifted — a wrong `skewX` sign shows up in `c`/`d` alone, and
 * a missing vertical scale shows up as a Y column that is `sec(skew)` too long.
 */
export function expectAffineEqual(
  actual: Affine2D,
  expected: Affine2D,
  tolerance: number,
  label: string,
): void {
  for (const key of AFFINE_KEYS) {
    expect(
      Math.abs(actual[key] - expected[key]),
      `${label}: ${key} expected ${expected[key]}, got ${actual[key]}`,
    ).toBeLessThanOrEqual(tolerance);
  }
}

/**
 * The point the mirror's `transform-origin: center center` resolves to, taken
 * from the inline box the mirror itself wrote. Read back from the element rather
 * than from the case input so a mirror that dropped `width`/`height` cannot
 * quietly agree with an origin computed from data it never used.
 */
export function centerOrigin(element: HTMLElement): { x: number; y: number } {
  const width = Number.parseFloat(element.style.width);
  const height = Number.parseFloat(element.style.height);
  expect(Number.isFinite(width), 'mirror wrote a numeric width').toBe(true);
  expect(Number.isFinite(height), 'mirror wrote a numeric height').toBe(true);
  return { x: width / 2, y: height / 2 };
}

/**
 * Wrap a matrix in the translation pair `transform-origin` implies:
 * `translate(origin) · matrix · translate(-origin)`. CSS applies the origin
 * around the whole transform list, so this is what an element's transform
 * actually maps its own local coordinates through.
 */
export function aboutOrigin(matrix: Affine2D, origin: { x: number; y: number }): Affine2D {
  return concat(
    concat(translation(origin.x, origin.y), matrix),
    translation(-origin.x, -origin.y),
  );
}

function translation(tx: number, ty: number): Affine2D {
  return { a: 1, b: 0, c: 0, d: 1, tx, ty };
}

/** Plain 2×3 composition. Deliberately re-written here: the specs must not lean
 *  on the engine's own composition to check the engine's own output. */
function concat(left: Affine2D, right: Affine2D): Affine2D {
  return {
    a: left.a * right.a + left.c * right.b,
    b: left.b * right.a + left.d * right.b,
    c: left.a * right.c + left.c * right.d,
    d: left.b * right.c + left.d * right.d,
    tx: left.a * right.tx + left.c * right.ty + left.tx,
    ty: left.b * right.tx + left.d * right.ty + left.ty,
  };
}

const DEG_TO_RAD = Math.PI / 180;

/**
 * The matrix CSS assigns to one transform function, straight from the spec's
 * definitions. Unknown names THROW rather than resolving to the identity, so a
 * mis-typed or newly added function fails the spec instead of being silently
 * dropped from the product.
 */
function functionMatrix(name: string, args: readonly number[]): Affine2D {
  switch (name) {
    case 'translate':
      return translation(args[0]!, args[1] ?? 0);
    case 'translateX':
      return translation(args[0]!, 0);
    case 'translateY':
      return translation(0, args[0]!);
    case 'rotate': {
      const radians = args[0]! * DEG_TO_RAD;
      const cos = Math.cos(radians);
      const sin = Math.sin(radians);
      return { a: cos, b: sin, c: -sin, d: cos, tx: 0, ty: 0 };
    }
    case 'skewX':
      return { a: 1, b: 0, c: Math.tan(args[0]! * DEG_TO_RAD), d: 1, tx: 0, ty: 0 };
    case 'skewY':
      return { a: 1, b: Math.tan(args[0]! * DEG_TO_RAD), c: 0, d: 1, tx: 0, ty: 0 };
    case 'scale':
      return { a: args[0]!, b: 0, c: 0, d: args[1] ?? args[0]!, tx: 0, ty: 0 };
    case 'scaleX':
      return { a: args[0]!, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    case 'scaleY':
      return { a: 1, b: 0, c: 0, d: args[0]!, tx: 0, ty: 0 };
    case 'matrix':
      return { a: args[0]!, b: args[1]!, c: args[2]!, d: args[3]!, tx: args[4]!, ty: args[5]! };
    default:
      throw new Error(`Unsupported CSS transform function: ${name}`);
  }
}

/**
 * Evaluate a CSS `transform` list into its matrix, left to right.
 *
 * jsdom hands `getComputedStyle().transform` back as the unparsed declaration,
 * so the jsdom spec has to do the CSS engine's job itself. Written generically
 * over the function grammar — NOT over the particular list the mirror happens to
 * emit — so a changed order, a changed sign or a dropped function all land as a
 * different matrix rather than passing unnoticed. The real-browser spec checks
 * this evaluator against Chromium on the same corpus.
 */
export function evaluateCssTransform(value: string): Affine2D {
  const functions = [...value.matchAll(/([a-zA-Z]+)\(([^)]*)\)/g)];
  expect(functions.length, `CSS transform declares at least one function: ${value}`).toBeGreaterThan(0);

  let matrix: Affine2D = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
  for (const [, name, rawArgs] of functions) {
    const args = rawArgs!.split(',').map((arg) => {
      const parsed = Number.parseFloat(arg);
      if (!Number.isFinite(parsed)) throw new Error(`Unparseable CSS argument: ${JSON.stringify(arg)}`);
      return parsed;
    });
    matrix = concat(matrix, functionMatrix(name!, args));
  }
  return matrix;
}
