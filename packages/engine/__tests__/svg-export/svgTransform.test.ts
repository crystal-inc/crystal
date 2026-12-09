import { describe, it, expect } from 'vitest';
import { nodeTransformAttr } from '../../src/svg-export/svgTransform';
import { transformAffine, type Affine2D } from '../../src/geometry/affine';
import type { TransformComponent } from '../../src/nodes/types';
import { evaluateSvgTransform } from './_svgTransformList';

const EXPLICIT_TRANSFORM = {
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  rotation: 0,
};

const BASIS_KEYS = ['a', 'b', 'c', 'd'] as const;
const TRANSLATION_KEYS = ['tx', 'ty'] as const;

/**
 * Two tolerances, because a basis cell and a translation are different physical
 * quantities and the attribute rounds them differently on purpose.
 *
 * A basis cell is dimensionless and goes through `coef`, which keeps six
 * significant digits — so on a unit-axis matrix the residue is at most 5e-7.
 * `tx`/`ty` are lengths and go through `fmt` at three decimals, where the
 * residue is up to half a step, 5e-4. One number cannot bound both without
 * being far too loose for the half it does not describe.
 *
 * Both are orders of magnitude under any real disagreement: a dropped shear
 * moves `c` by `sin k`, and the wrong shear notation makes the Y column `sec k`
 * too long.
 */
const BASIS_TOLERANCE = 1e-6;
const TRANSLATION_TOLERANCE = 5e-4;

function expectAffineEqual(
  actual: Affine2D,
  expected: Affine2D,
  label: string,
): void {
  for (const [keys, tolerance] of [
    [BASIS_KEYS, BASIS_TOLERANCE],
    [TRANSLATION_KEYS, TRANSLATION_TOLERANCE],
  ] as const) {
    for (const key of keys) {
      expect(
        Math.abs(actual[key] - expected[key]),
        `${label}: ${key} expected ${expected[key]}, got ${actual[key]}`,
      ).toBeLessThanOrEqual(tolerance);
    }
  }
}

describe('nodeTransformAttr', () => {
  it('returns null for the identity transform', () => {
    expect(nodeTransformAttr(EXPLICIT_TRANSFORM)).toBeNull();
  });

  it('emits the canonical matrix for a positioned node', () => {
    const t = { ...EXPLICIT_TRANSFORM, x: 12, y: 34, height: 50 };
    expect(nodeTransformAttr(t)).toBe('matrix(1 0 0 1 12 34)');
  });

  it('emits the canonical matrix for a node turned about its own centre', () => {
    // 30° clockwise on a y-down canvas: the X axis lands on (cos 30, sin 30).
    // `transformAffine` folds the centre-pivot translate pair into tx/ty, so a
    // node whose centre is (50, 40) and which turns 30° about it moves its own
    // local origin to (50, 40) - R(30)·(40, 20) = (50 - 24.641, 40 - 37.320).
    const t = {
      ...EXPLICIT_TRANSFORM,
      x: 10,
      y: 20,
      width: 80,
      height: 40,
      rotation: 30,
    };
    expect(nodeTransformAttr(t)).toBe(
      'matrix(0.866025 0.5 -0.5 0.866025 25.359 2.679)',
    );
  });

  it('emits the canonical matrix for a horizontal flip', () => {
    const t = {
      ...EXPLICIT_TRANSFORM,
      width: 60,
      height: 30,
      flipHorizontal: true,
    };
    expect(nodeTransformAttr(t)).toBe('matrix(-1 0 0 1 60 0)');
  });

  /**
   * The rule the two forms above are instances of, and the reason the exporter
   * emits a matrix at all.
   *
   * `matrix()` is not a stylistic choice: CSS Transforms Level 1 says a
   * transform list serializes to exactly one `matrix()`, and the alternative
   * here cannot express this model's shear. SVG's `skewX(k)` sends the Y axis to
   * `(tan k, 1)` where ours is the UNIT `(sin k, cos k)` — the same direction,
   * `sec k` too long — so the faithful named form needs a compensating
   * `scale(1, cos k)`, and needing that `cos` is the tell that named operations
   * are the wrong tool.
   *
   * This asserts the attribute MEANS the canonical matrix rather than merely
   * mentioning the right words: the emitted list is evaluated under SVG's own
   * grammar by `_svgTransformList.ts` and compared component by component. It is
   * therefore independent of which notation the exporter picks — a future
   * change of text form keeps this test, and a future change of GEOMETRY breaks
   * it.
   *
   * The corpus is chosen so every plausible way of getting it wrong moves at
   * least one component by O(1) rather than by a rounding error.
   */
  const FAITHFUL_CASES: ReadonlyArray<{
    name: string;
    transform: TransformComponent;
  }> = [
    {
      name: 'shear alone',
      transform: {
        x: -30,
        y: 15,
        width: 120,
        height: 40,
        rotation: 0,
        skew: 30,
      },
    },
    {
      name: 'negative shear alone',
      transform: {
        x: 12,
        y: 34,
        width: 90,
        height: 70,
        rotation: 0,
        skew: -30,
      },
    },
    {
      name: 'rotation and shear',
      transform: {
        x: 150,
        y: 150,
        width: 100,
        height: 100,
        rotation: 45,
        skew: 30,
      },
    },
    {
      name: 'rotation past a half turn with a negative shear',
      transform: {
        x: 7,
        y: -9,
        width: 90,
        height: 110,
        rotation: 200,
        skew: -12.5,
      },
    },
    {
      name: 'shear with a flip',
      transform: {
        x: 0,
        y: 0,
        width: 64,
        height: 48,
        rotation: 15,
        skew: 30,
        flipHorizontal: true,
      },
    },
    {
      name: 'shear near the persistable bound',
      transform: {
        x: 30,
        y: 30,
        width: 100,
        height: 100,
        rotation: 10,
        skew: 80,
      },
    },
    {
      name: 'rotation without shear',
      transform: { x: 5, y: 5, width: 50, height: 50, rotation: 45 },
    },
    {
      name: 'flip without shear',
      transform: {
        x: 5,
        y: 5,
        width: 50,
        height: 50,
        rotation: 45,
        flipHorizontal: true,
      },
    },
  ];

  it.each(FAITHFUL_CASES)(
    'resolves $name to the canonical affine',
    ({ transform }) => {
      expectAffineEqual(
        evaluateSvgTransform(nodeTransformAttr(transform)),
        transformAffine(transform),
        'exported transform',
      );
    },
  );
});
