/**
 * `transformBoxCoverage` — how much of a parent's transform box a child's
 * transform box actually covers, under the FULL affine of both.
 *
 * The question it answers is structural and nothing else: translation, ancestor
 * transforms, rotation, skew and flip all count, while fill opacity, contour,
 * clipping, stroke and effects do not. That is why the primitive takes boxes
 * rather than nodes — a caller holding a logical instance layer has a world
 * affine and a size, and no node id to look up.
 */
import { describe, it, expect } from 'vitest';
import {
  concatAffine,
  rotationAffine,
  scaleAffine,
  transformAffine,
  translateAffine,
  transformBoxCoverage,
  type Affine2D,
  type TransformBox,
} from '../../src/geometry';

interface BoxSpec {
  readonly x?: number;
  readonly y?: number;
  readonly width: number;
  readonly height: number;
  readonly rotation?: number;
  readonly skew?: number;
  readonly flipHorizontal?: boolean;
}

/** A box placed exactly the way a node's own transform places it. */
function box(spec: BoxSpec, ancestor?: Affine2D): TransformBox {
  const local = transformAffine({
    x: spec.x ?? 0,
    y: spec.y ?? 0,
    width: spec.width,
    height: spec.height,
    rotation: spec.rotation ?? 0,
    ...(spec.skew === undefined ? {} : { skew: spec.skew }),
    ...(spec.flipHorizontal === undefined
      ? {}
      : { flipHorizontal: spec.flipHorizontal }),
  });
  return {
    worldAffine: ancestor ? concatAffine(ancestor, local) : local,
    width: spec.width,
    height: spec.height,
  };
}

const PARENT = box({ width: 100, height: 100 });

describe('transformBoxCoverage — axis-aligned coverage', () => {
  it('reports full coverage for a child that exactly fills its parent', () => {
    expect(transformBoxCoverage(box({ width: 100, height: 100 }), PARENT)).toBe(
      1,
    );
  });

  it('reports exactly 0.99 for a child one hundredth short of its parent', () => {
    expect(
      transformBoxCoverage(box({ width: 100, height: 99 }), PARENT),
    ).toBeCloseTo(0.99, 12);
  });

  it('reports just under 0.99 for a child one pixel shorter still', () => {
    const coverage = transformBoxCoverage(
      box({ width: 100, height: 98.9 }),
      PARENT,
    );
    expect(coverage).toBeCloseTo(0.989, 12);
    expect(coverage).toBeLessThan(0.99);
  });

  it('clamps a larger centred child to full coverage', () => {
    expect(
      transformBoxCoverage(
        box({ x: -50, y: -50, width: 200, height: 200 }),
        PARENT,
      ),
    ).toBe(1);
  });

  it('measures the true intersection of a larger but offset child', () => {
    // 200x200 dropped at (50,50) overlaps the parent's bottom-right quadrant
    // only: 50 x 50 of 100 x 100.
    expect(
      transformBoxCoverage(
        box({ x: 50, y: 50, width: 200, height: 200 }),
        PARENT,
      ),
    ).toBeCloseTo(0.25, 12);
  });

  it('reports no coverage for a child entirely outside its parent', () => {
    expect(
      transformBoxCoverage(box({ x: 300, y: 300, width: 50, height: 50 }), PARENT),
    ).toBe(0);
  });
});

describe('transformBoxCoverage — rotation, skew and flip', () => {
  it('keeps full coverage for a quarter-turn about the shared centre', () => {
    expect(
      transformBoxCoverage(
        box({ width: 100, height: 100, rotation: 90 }),
        PARENT,
      ),
    ).toBeCloseTo(1, 12);
  });

  it('measures the octagon a half-turn-of-a-quarter leaves behind', () => {
    // Two congruent squares sharing a centre at 45° intersect in a regular
    // octagon of area 2a²(√2 − 1) — 0.8284… of the parent, NOT the 1.0 an
    // axis-aligned width/height comparison would report.
    expect(
      transformBoxCoverage(
        box({ width: 100, height: 100, rotation: 45 }),
        PARENT,
      ),
    ).toBeCloseTo(2 * (Math.SQRT2 - 1), 9);
  });

  it('keeps full coverage for a mirrored child that still fills the box', () => {
    expect(
      transformBoxCoverage(
        box({ width: 100, height: 100, flipHorizontal: true }),
        PARENT,
      ),
    ).toBeCloseTo(1, 12);
  });

  it('loses coverage when a skew shears the child off the parent', () => {
    // transformAffine skews about the box centre, so a 30° skew pushes the top
    // and bottom edges out in opposite directions and uncovers two triangles.
    const coverage = transformBoxCoverage(
      box({ width: 100, height: 100, skew: 30 }),
      PARENT,
    );
    expect(coverage).toBeLessThan(1);
    expect(coverage).toBeGreaterThan(0.5);
  });
});

describe('transformBoxCoverage — ancestor transforms', () => {
  it.each([
    ['a rotation', rotationAffine(37)],
    ['a translation', translateAffine(-410, 260)],
    ['a scale', scaleAffine(3, 0.5)],
    [
      'a rotated, translated, scaled chain',
      concatAffine(
        concatAffine(translateAffine(120, -40), rotationAffine(-23)),
        scaleAffine(2, 2),
      ),
    ],
  ])('is unchanged when %s carries both boxes', (_label, ancestor) => {
    const child = { x: 4, y: 6, width: 90, height: 88, rotation: 12 } as const;
    expect(
      transformBoxCoverage(box(child, ancestor), box({ width: 100, height: 100 }, ancestor)),
    ).toBeCloseTo(
      transformBoxCoverage(box(child), box({ width: 100, height: 100 })),
      9,
    );
  });

  it('measures a child that only its ancestor chain moves over the parent', () => {
    // Same local box, but carried by a chain that drops it exactly onto the
    // parent. Coverage must follow the composed affine, not the local values.
    const covering = box(
      { x: 0, y: 0, width: 100, height: 100 },
      translateAffine(0, 0),
    );
    const displaced = box(
      { x: 0, y: 0, width: 100, height: 100 },
      translateAffine(100, 0),
    );
    expect(transformBoxCoverage(covering, PARENT)).toBe(1);
    expect(transformBoxCoverage(displaced, PARENT)).toBe(0);
  });
});

describe('transformBoxCoverage — degenerate geometry fails closed', () => {
  it.each([
    ['zero width', { width: 0, height: 100 }],
    ['zero height', { width: 100, height: 0 }],
    ['non-finite width', { width: Number.NaN, height: 100 }],
    ['infinite height', { width: 100, height: Number.POSITIVE_INFINITY }],
  ])('reports no coverage for a parent with %s', (_label, spec) => {
    expect(
      transformBoxCoverage(box({ width: 100, height: 100 }), box(spec)),
    ).toBe(0);
  });

  it('reports no coverage for a parent collapsed by a singular affine', () => {
    expect(
      transformBoxCoverage(box({ width: 100, height: 100 }), {
        worldAffine: scaleAffine(0, 1),
        width: 100,
        height: 100,
      }),
    ).toBe(0);
  });

  it.each([
    ['a non-finite size', { width: Number.NaN, height: 100 }],
    ['an infinite size', { width: 100, height: Number.POSITIVE_INFINITY }],
  ])('reports no coverage for a child with %s', (_label, spec) => {
    expect(transformBoxCoverage(box(spec), PARENT)).toBe(0);
  });

  it('reports no coverage for a child carried by a non-finite affine', () => {
    expect(
      transformBoxCoverage(
        {
          worldAffine: translateAffine(Number.NaN, 0),
          width: 100,
          height: 100,
        },
        PARENT,
      ),
    ).toBe(0);
  });
});
